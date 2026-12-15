import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { DeliveryAttemptModel, type DeliveryAttempt } from '../models/DeliveryAttempt.js';
import { EventModel, type Event, type EventStatus } from '../models/Event.js';
import { getRetryAt, type RetryPolicy } from './retryPolicy.js';

export type ProcessingEvent = Event & {
  _id: Types.ObjectId;
  get(path: string): unknown;
};

export type DeliveryAttemptDocument = DeliveryAttempt & {
  _id: Types.ObjectId;
  get(path: string): unknown;
};

export interface DeliveryOutcome {
  status: 'succeeded' | 'failed';
  duration: number;
  attemptedAt: Date;
  errorMessage?: string;
  responseStatus?: number;
  responseBody?: string;
  permanentFailure?: boolean;
}

export interface FailureDecision {
  eventStatus: 'retrying' | 'failed';
  retryAt: Date | null;
  permanentFailure: boolean;
  errorMessage: string;
}

export const retryPolicy: RetryPolicy = {
  maxAttempts: env.DELIVERY_MAX_ATTEMPTS,
  initialDelayMs: env.DELIVERY_INITIAL_DELAY_MS,
  maxDelayMs: env.DELIVERY_MAX_DELAY_MS,
  jitterRatio: env.DELIVERY_RETRY_JITTER_RATIO
};

export async function transitionProcessingEvent(
  eventId: Types.ObjectId,
  workerId: string,
  status: Exclude<EventStatus, 'processing' | 'pending'>,
  now: Date,
  options: { nextAttemptAt?: Date | null; lastError?: string } = {}
): Promise<boolean> {
  if (!['retrying', 'paused', 'delivered', 'failed'].includes(status)) {
    throw new Error(`Invalid event transition from processing to ${status}.`);
  }

  const setFields: Record<string, unknown> = {
    status,
    nextAttemptAt: options.nextAttemptAt ?? null
  };
  if (options.lastError) setFields.lastError = options.lastError;
  const unsetFields: Record<string, 1> = {
    lockedBy: 1,
    lockedAt: 1,
    leaseExpiresAt: 1
  };
  if (status === 'delivered') unsetFields.lastError = 1;

  const update = await EventModel.findOneAndUpdate(
    {
      _id: eventId,
      status: 'processing',
      lockedBy: workerId,
      leaseExpiresAt: { $gt: now }
    },
    {
      $set: setFields,
      $unset: unsetFields
    },
    { returnDocument: 'after', runValidators: true }
  );
  if (update?.replayOf && (status === 'delivered' || status === 'failed')) {
    await EventModel.updateOne(
      { _id: update.replayOf, activeReplayId: eventId },
      { $unset: { activeReplayId: 1, activeReplayLeaseUntil: 1 } }
    );
  }
  return update !== null;
}

export async function beginDeliveryAttempt(
  event: ProcessingEvent,
  workerId: string,
  now: Date,
  attemptedAt = now
): Promise<number | null> {
  const updated = await EventModel.findOneAndUpdate(
    {
      _id: event._id,
      status: 'processing',
      lockedBy: workerId,
      leaseExpiresAt: { $gt: now },
      attemptCount: event.attemptCount
    },
    { $inc: { attemptCount: 1 } },
    { returnDocument: 'after', runValidators: true }
  );

  if (!updated) return null;

  const attemptNumber = updated.attemptCount;
  await DeliveryAttemptModel.create({
    eventId: event._id,
    endpointId: event.endpointId,
    attemptNumber,
    status: 'started',
    duration: 0,
    attemptedAt
  });
  return attemptNumber;
}

export function decideFailure(
  attemptNumber: number,
  errorMessage: string,
  permanentFailure: boolean,
  now: Date,
  random: () => number = Math.random
): FailureDecision {
  const retryAt = permanentFailure ? null : getRetryAt(attemptNumber, now, retryPolicy, random);
  return {
    eventStatus: retryAt ? 'retrying' : 'failed',
    retryAt,
    permanentFailure,
    errorMessage: errorMessage.slice(0, 2000)
  };
}

export async function completeDeliveryAttempt(
  eventId: Types.ObjectId,
  workerId: string,
  attemptNumber: number,
  outcome: DeliveryOutcome,
  now: Date,
  random: () => number = Math.random
): Promise<void> {
  if (outcome.status === 'succeeded') {
    const savedAttempt = await DeliveryAttemptModel.findOneAndUpdate(
      { eventId, attemptNumber, status: 'started' },
      {
        $set: {
          status: 'succeeded',
          duration: outcome.duration,
          attemptedAt: outcome.attemptedAt,
          ...(outcome.responseStatus === undefined ? {} : { responseStatus: outcome.responseStatus }),
          ...(outcome.responseBody === undefined ? {} : { responseBody: outcome.responseBody })
        }
      },
      { returnDocument: 'after', runValidators: true }
    );
    if (!savedAttempt) return;
    await transitionProcessingEvent(eventId, workerId, 'delivered', now);
    return;
  }

  const decision = decideFailure(
    attemptNumber,
    outcome.errorMessage ?? 'Webhook delivery failed.',
    outcome.permanentFailure ?? false,
    now,
    random
  );
  const savedAttempt = await DeliveryAttemptModel.findOneAndUpdate(
    { eventId, attemptNumber, status: 'started' },
    {
      $set: {
        status: 'failed',
        duration: outcome.duration,
        attemptedAt: outcome.attemptedAt,
        errorMessage: decision.errorMessage,
        permanentFailure: decision.permanentFailure,
        ...(decision.retryAt ? { retryAt: decision.retryAt } : {}),
        ...(outcome.responseStatus === undefined ? {} : { responseStatus: outcome.responseStatus }),
        ...(outcome.responseBody === undefined ? {} : { responseBody: outcome.responseBody })
      },
      ...(decision.retryAt ? {} : { $unset: { retryAt: 1 } })
    },
    { returnDocument: 'after', runValidators: true }
  );
  if (!savedAttempt) return;

  await transitionProcessingEvent(eventId, workerId, decision.eventStatus, now, {
    nextAttemptAt: decision.retryAt,
    lastError: decision.errorMessage
  });
}

export async function createRecoveredFailure(
  event: ProcessingEvent,
  attemptNumber: number,
  now: Date,
  errorMessage: string,
  attemptedAt = now
): Promise<DeliveryAttemptDocument> {
  const decision = decideFailure(attemptNumber, errorMessage, false, now);
  const failureFields = {
    endpointId: event.endpointId,
    status: 'failed' as const,
    duration: Math.max(0, now.getTime() - attemptedAt.getTime()),
    attemptedAt,
    errorMessage: decision.errorMessage,
    permanentFailure: false,
    ...(decision.retryAt ? { retryAt: decision.retryAt } : {})
  };
  const updateStartedAttempt = () =>
    DeliveryAttemptModel.findOneAndUpdate(
      { eventId: event._id, attemptNumber, status: 'started' },
      {
        $set: failureFields,
        ...(decision.retryAt ? {} : { $unset: { retryAt: 1 } })
      },
      { returnDocument: 'after', runValidators: true }
    );

  const recoveredAttempt = await updateStartedAttempt();
  if (recoveredAttempt) return recoveredAttempt;

  let existingAttempt = (await DeliveryAttemptModel.findOne({
    eventId: event._id,
    attemptNumber
  })) as DeliveryAttemptDocument | null;
  if (existingAttempt?.status === 'started') {
    const retriedRecovery = await updateStartedAttempt();
    if (retriedRecovery) return retriedRecovery;
    existingAttempt = (await DeliveryAttemptModel.findOne({
      eventId: event._id,
      attemptNumber
    })) as DeliveryAttemptDocument | null;
  }
  if (existingAttempt && existingAttempt.status !== 'started') return existingAttempt;
  if (existingAttempt?.status === 'started') {
    throw new Error('Unable to reconcile the expired delivery attempt.');
  }

  try {
    return (await DeliveryAttemptModel.create({
      eventId: event._id,
      attemptNumber,
      ...failureFields
    })) as DeliveryAttemptDocument;
  } catch (error) {
    const duplicateKey =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000;
    if (!duplicateKey) throw error;

    let concurrentlyRecorded = (await DeliveryAttemptModel.findOne({
      eventId: event._id,
      attemptNumber
    })) as DeliveryAttemptDocument | null;
    if (!concurrentlyRecorded) throw error;
    if (concurrentlyRecorded.status === 'started') {
      const retriedRecovery = await updateStartedAttempt();
      if (retriedRecovery) return retriedRecovery;
      concurrentlyRecorded = (await DeliveryAttemptModel.findOne({
        eventId: event._id,
        attemptNumber
      })) as DeliveryAttemptDocument | null;
    }
    if (!concurrentlyRecorded || concurrentlyRecorded.status === 'started') {
      throw new Error('Unable to reconcile the concurrently started delivery attempt.');
    }
    return concurrentlyRecorded as DeliveryAttemptDocument;
  }
}
