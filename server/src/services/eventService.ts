import { Types } from 'mongoose';
import { DeliveryAttemptModel } from '../models/DeliveryAttempt.js';
import { EndpointModel } from '../models/Endpoint.js';
import { EventModel, type Event, type EventStatus } from '../models/Event.js';
import { AppError } from '../utils/AppError.js';

export interface CreateEventInput {
  endpointId: string;
  eventType: string;
  payload: Record<string, unknown>;
  idempotencyKey?: string;
}

export interface EventFilters {
  page: number;
  limit: number;
  status?: EventStatus | undefined;
  eventType?: string | undefined;
  endpointId?: string | undefined;
  search?: string | undefined;
  sort: 'asc' | 'desc';
}

export interface SafeEvent {
  id: string;
  endpointId: string;
  eventType: string;
  payload: Record<string, unknown>;
  status: EventStatus;
  attemptCount: number;
  nextAttemptAt: Date | null;
  createdAt: Date;
  replayOf?: string;
  replayInitiatedBy?: string;
  replayInitiatedAt?: Date;
  replayInProgress?: boolean;
  lastError?: string;
}

function toSafeEvent(
  event: Event & { _id: Types.ObjectId; get(path: string): unknown }
): SafeEvent {
  const createdAt = event.get('createdAt');
  if (!(createdAt instanceof Date)) {
    throw new Error('Event createdAt timestamp is missing.');
  }

  return {
    id: event._id.toString(),
    endpointId: event.endpointId.toString(),
    eventType: event.eventType,
    payload: event.payload,
    status: event.status,
    attemptCount: event.attemptCount,
    nextAttemptAt: event.nextAttemptAt,
    createdAt,
    ...(event.lastError ? { lastError: event.lastError } : {}),
    ...(event.replayOf ? { replayOf: event.replayOf.toString() } : {}),
    ...(event.replayInitiatedBy ? { replayInitiatedBy: event.replayInitiatedBy.toString() } : {}),
    ...(event.replayInitiatedAt ? { replayInitiatedAt: event.replayInitiatedAt } : {})
  };
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 11000
  );
}

export async function createEvent(userId: string, input: CreateEventInput): Promise<SafeEvent> {
  const endpoint = await EndpointModel.findOne({
    _id: input.endpointId,
    userId: new Types.ObjectId(userId),
    deletedAt: null
  });
  if (!endpoint) {
    throw new AppError(404, 'endpoint_not_found', 'The requested endpoint was not found.');
  }
  if (!endpoint.enabled) {
    throw new AppError(409, 'endpoint_disabled', 'Events cannot be created for a disabled endpoint.');
  }

  try {
    const event = await EventModel.create({
      userId: new Types.ObjectId(userId),
      endpointId: endpoint._id,
      eventType: input.eventType,
      payload: input.payload,
      ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
      status: 'pending',
      attemptCount: 0,
      nextAttemptAt: new Date()
    });
    return toSafeEvent(event);
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError(
        409,
        'duplicate_idempotency_key',
        'An event with this idempotency key already exists for your account.'
      );
    }
    throw error;
  }
}

export async function listEvents(
  userId: string,
  filters: EventFilters
): Promise<{ events: SafeEvent[]; pagination: { page: number; limit: number; total: number; totalPages: number } }> {
  const filter: Record<string, unknown> = { userId: new Types.ObjectId(userId) };
  if (filters.status) filter.status = filters.status;
  if (filters.eventType) filter.eventType = filters.eventType;
  if (filters.endpointId) filter.endpointId = new Types.ObjectId(filters.endpointId);
  if (filters.search) {
    const escaped = filters.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const searchConditions: Record<string, unknown>[] = [
      { eventType: { $regex: escaped, $options: 'i' } }
    ];
    if (Types.ObjectId.isValid(filters.search)) {
      searchConditions.push({ _id: new Types.ObjectId(filters.search) });
    }
    filter.$or = searchConditions;
  }

  const [events, total] = await Promise.all([
    EventModel.find(filter)
      .sort({ createdAt: filters.sort === 'asc' ? 1 : -1 })
      .skip((filters.page - 1) * filters.limit)
      .limit(filters.limit),
    EventModel.countDocuments(filter)
  ]);

  return {
    events: events.map(toSafeEvent),
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total,
      totalPages: Math.ceil(total / filters.limit)
    }
  };
}

export async function replayEvent(userId: string, id: string): Promise<SafeEvent> {
  if (!Types.ObjectId.isValid(id)) {
    throw new AppError(400, 'invalid_id', 'A valid event ID is required.');
  }
  const requestedEvent = await EventModel.findOne({
    _id: id,
    userId: new Types.ObjectId(userId)
  });
  if (!requestedEvent) {
    throw new AppError(404, 'event_not_found', 'The requested event was not found.');
  }
  if (!['failed', 'delivered'].includes(requestedEvent.status)) {
    throw new AppError(409, 'event_not_replayable', 'Only failed or delivered events can be replayed.');
  }

  const sourceEventId = requestedEvent.sourceEventId ?? requestedEvent._id;
  const existingSource = await EventModel.findOne({
    _id: sourceEventId,
    userId: new Types.ObjectId(userId)
  }).select('activeReplayId activeReplayLeaseUntil');
  if (existingSource?.activeReplayId) {
    const activeExecution = await EventModel.findById(existingSource.activeReplayId).select('status');
    const reservationExpired =
      existingSource.activeReplayLeaseUntil instanceof Date &&
      existingSource.activeReplayLeaseUntil.getTime() <= Date.now();
    if (
      (activeExecution && ['delivered', 'failed'].includes(activeExecution.status)) ||
      (!activeExecution && reservationExpired)
    ) {
      await EventModel.updateOne(
        { _id: sourceEventId, activeReplayId: existingSource.activeReplayId },
        { $unset: { activeReplayId: 1, activeReplayLeaseUntil: 1 } }
      );
    }
  }
  const reservedReplayId = new Types.ObjectId();
  const sourceEvent = await EventModel.findOneAndUpdate(
    {
      _id: sourceEventId,
      userId: new Types.ObjectId(userId),
      status: { $in: ['failed', 'delivered'] },
      activeReplayId: { $exists: false }
    },
    {
      $set: {
        activeReplayId: reservedReplayId,
        activeReplayLeaseUntil: new Date(Date.now() + 5 * 60_000)
      }
    },
    { returnDocument: 'after' }
  );
  if (!sourceEvent) {
    throw new AppError(409, 'replay_in_progress', 'A replay for this event is already in progress.');
  }

  let replay: Event & { _id: Types.ObjectId; get(path: string): unknown };
  try {
    replay = await EventModel.create({
      _id: reservedReplayId,
      userId: sourceEvent.userId,
      endpointId: requestedEvent.endpointId,
      eventType: requestedEvent.eventType,
      payload: requestedEvent.payload,
      status: 'pending',
      attemptCount: 0,
      nextAttemptAt: new Date(),
      replayOf: sourceEvent._id,
      sourceEventId: sourceEvent._id,
      replayInitiatedBy: new Types.ObjectId(userId),
      replayInitiatedAt: new Date()
    });
  } catch (error) {
    const persistedReplay = await EventModel.findById(reservedReplayId);
    if (persistedReplay) return toSafeEvent(persistedReplay);
    await EventModel.updateOne(
      { _id: sourceEvent._id, activeReplayId: reservedReplayId },
      { $unset: { activeReplayId: 1, activeReplayLeaseUntil: 1 } }
    );
    throw error;
  }
  return toSafeEvent(replay);
}

export interface AttemptFilters {
  page: number;
  limit: number;
  status?: 'started' | 'succeeded' | 'failed' | undefined;
}

export async function listEventAttempts(
  userId: string,
  id: string,
  filters: AttemptFilters
): Promise<{
  attempts: Array<{
    attemptNumber: number;
    status: string;
    responseStatus: number | null;
    errorMessage: string | null;
    duration: number;
    attemptedAt: Date;
    retryAt: Date | null;
    executionEventId: string;
  }>;
  pagination: { page: number; limit: number; total: number; totalPages: number };
}> {
  if (!Types.ObjectId.isValid(id)) {
    throw new AppError(400, 'invalid_id', 'A valid event ID is required.');
  }
  const event = await EventModel.findOne({
    _id: id,
    userId: new Types.ObjectId(userId)
  }).select('_id sourceEventId replayOf');
  if (!event) {
    throw new AppError(404, 'event_not_found', 'The requested event was not found.');
  }
  const sourceId = event.sourceEventId ?? event._id;
  const executions = await EventModel.find({
    userId: new Types.ObjectId(userId),
    $or: [{ _id: sourceId }, { replayOf: sourceId }]
  }).select('_id');
  const eventIds = executions.map((execution) => execution._id);
  const attemptFilter: Record<string, unknown> = { eventId: { $in: eventIds } };
  if (filters.status) attemptFilter.status = filters.status;
  const [attempts, total] = await Promise.all([
    DeliveryAttemptModel.find(attemptFilter)
      .sort({ attemptedAt: -1 })
      .skip((filters.page - 1) * filters.limit)
      .limit(filters.limit)
      .select('eventId attemptNumber status responseStatus errorMessage duration attemptedAt retryAt'),
    DeliveryAttemptModel.countDocuments(attemptFilter)
  ]);
  return {
    attempts: attempts.map((attempt) => ({
      attemptNumber: attempt.attemptNumber,
      status: attempt.status,
      responseStatus: attempt.responseStatus ?? null,
      errorMessage: attempt.errorMessage ?? null,
      duration: attempt.duration,
      attemptedAt: attempt.attemptedAt,
      retryAt: attempt.retryAt ?? null,
      executionEventId: attempt.eventId.toString()
    })),
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total,
      totalPages: Math.ceil(total / filters.limit)
    }
  };
}

export async function getEvent(userId: string, id: string): Promise<{
  event: SafeEvent;
  endpoint: { id: string; name: string; url: string; enabled: boolean; paused: boolean };
}> {
  if (!Types.ObjectId.isValid(id)) {
    throw new AppError(400, 'invalid_id', 'A valid event ID is required.');
  }

  const event = await EventModel.findOne({ _id: id, userId: new Types.ObjectId(userId) });
  if (!event) {
    throw new AppError(404, 'event_not_found', 'The requested event was not found.');
  }

  const endpoint = await EndpointModel.findOne({
    _id: event.endpointId,
    userId: new Types.ObjectId(userId)
  });
  if (!endpoint) {
    throw new AppError(404, 'endpoint_not_found', 'The event endpoint was not found.');
  }

  let replayInProgress = false;
  if (event.activeReplayId) {
    const activeReplay = await EventModel.findOne({
      _id: event.activeReplayId,
      userId: event.userId
    }).select('status');
    replayInProgress = activeReplay
      ? !['delivered', 'failed'].includes(activeReplay.status)
      : event.activeReplayLeaseUntil instanceof Date && event.activeReplayLeaseUntil.getTime() > Date.now();
  }

  return {
    event: { ...toSafeEvent(event), replayInProgress },
    endpoint: {
      id: endpoint._id.toString(),
      name: endpoint.name,
      url: endpoint.url,
      enabled: endpoint.enabled,
      paused: endpoint.paused
    }
  };
}
