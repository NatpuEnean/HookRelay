import { Types } from 'mongoose';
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
    createdAt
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

export async function getEvent(userId: string, id: string): Promise<{
  event: SafeEvent;
  endpoint: { id: string; name: string; url: string; enabled: boolean };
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

  return {
    event: toSafeEvent(event),
    endpoint: {
      id: endpoint._id.toString(),
      name: endpoint.name,
      url: endpoint.url,
      enabled: endpoint.enabled
    }
  };
}
