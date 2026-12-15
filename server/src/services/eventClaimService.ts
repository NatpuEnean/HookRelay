import { env } from '../config/env.js';
import { DeliveryAttemptModel } from '../models/DeliveryAttempt.js';
import { EventModel } from '../models/Event.js';
import {
  createRecoveredFailure,
  type DeliveryAttemptDocument,
  type ProcessingEvent,
  retryPolicy,
  transitionProcessingEvent
} from './deliveryStateService.js';
import { getRetryAt } from './retryPolicy.js';

function getAttemptRetryAt(
  attempt: DeliveryAttemptDocument,
  attemptNumber: number,
  now: Date
): Date | null {
  return attempt.retryAt ?? getRetryAt(attemptNumber, now, retryPolicy);
}

async function applyRecoveredAttempt(
  event: ProcessingEvent,
  workerId: string,
  attempt: DeliveryAttemptDocument,
  now: Date
): Promise<void> {
  if (attempt.status === 'succeeded') {
    await transitionProcessingEvent(event._id, workerId, 'delivered', now);
    return;
  }

  const retryAt = getAttemptRetryAt(attempt, event.attemptCount, now);
  const permanentFailure = attempt.permanentFailure ?? false;
  const shouldRetry =
    attempt.status === 'failed' &&
    !permanentFailure &&
    event.attemptCount < retryPolicy.maxAttempts &&
    retryAt !== null;

  await transitionProcessingEvent(
    event._id,
    workerId,
    shouldRetry ? 'retrying' : 'failed',
    now,
    {
      nextAttemptAt: shouldRetry ? retryAt : null,
      lastError: attempt.errorMessage ?? 'Previous delivery worker lease expired.'
    }
  );
}

async function recoverExpiredLease(workerId: string, now: Date): Promise<void> {
  const recovered = await EventModel.findOneAndUpdate(
    {
      status: 'processing',
      $or: [
        { leaseExpiresAt: { $lte: now } },
        { leaseExpiresAt: { $exists: false } }
      ]
    },
    {
      $set: {
        lockedBy: workerId,
        lockedAt: now,
        leaseExpiresAt: new Date(now.getTime() + env.WORKER_LEASE_MS)
      }
    },
    { returnDocument: 'after', sort: { leaseExpiresAt: 1, createdAt: 1 } }
  );

  if (!recovered) return;
  const event = recovered as ProcessingEvent;

  if (event.attemptCount === 0) {
    await transitionProcessingEvent(event._id, workerId, 'retrying', now, {
      nextAttemptAt: now
    });
    return;
  }

  let attempt = (await DeliveryAttemptModel.findOne({
    eventId: event._id,
    attemptNumber: event.attemptCount
  })) as DeliveryAttemptDocument | null;

  if (attempt?.status === 'started') {
    const attemptedAt = attempt.get('attemptedAt');
    attempt = await createRecoveredFailure(
      event,
      event.attemptCount,
      now,
      'Worker lease expired before the delivery outcome was recorded.',
      attemptedAt instanceof Date ? attemptedAt : now
    );
  } else if (!attempt) {
    attempt = await createRecoveredFailure(
      event,
      event.attemptCount,
      now,
      'Worker lease expired before the delivery attempt was recorded.'
    );
  }

  await applyRecoveredAttempt(event, workerId, attempt, now);
}

export async function claimNextEvent(
  workerId: string,
  now = new Date()
): Promise<ProcessingEvent | null> {
  await recoverExpiredLease(workerId, now);

  const event = await EventModel.findOneAndUpdate(
    {
      status: { $in: ['pending', 'retrying'] },
      nextAttemptAt: { $lte: now }
    },
    {
      $set: {
        status: 'processing',
        lockedBy: workerId,
        lockedAt: now,
        leaseExpiresAt: new Date(now.getTime() + env.WORKER_LEASE_MS),
        nextAttemptAt: null
      }
    },
    {
      returnDocument: 'after',
      sort: { nextAttemptAt: 1, createdAt: 1 },
      runValidators: true
    }
  );

  return event as ProcessingEvent | null;
}
