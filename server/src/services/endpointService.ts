import { randomBytes } from 'node:crypto';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { EndpointModel, type Endpoint } from '../models/Endpoint.js';
import { DeliveryAttemptModel } from '../models/DeliveryAttempt.js';
import { EventModel } from '../models/Event.js';
import { AppError } from '../utils/AppError.js';
import { encryptEndpointSecret } from '../utils/secretEncryption.js';

export interface EndpointInput {
  name: string;
  url: string;
}

export interface EndpointUpdate {
  name?: string;
  url?: string;
  enabled?: boolean;
  paused?: boolean;
}

export interface SafeEndpoint {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  paused: boolean;
  createdAt: Date;
  updatedAt: Date;
  lastSuccessfulDeliveryAt: Date | null;
  mostRecentFailureAt: Date | null;
}

function requiredTimestamp(document: { get(path: string): unknown }, field: string): Date {
  const value = document.get(field);
  if (!(value instanceof Date)) {
    throw new Error(`Endpoint ${field} timestamp is missing.`);
  }
  return value;
}

function toSafeEndpoint(
  endpoint: Endpoint & { _id: Types.ObjectId; get(path: string): unknown }
): SafeEndpoint {
  return {
    id: endpoint._id.toString(),
    name: endpoint.name,
    url: endpoint.url,
    enabled: endpoint.enabled,
    paused: endpoint.paused,
    createdAt: requiredTimestamp(endpoint, 'createdAt'),
    updatedAt: requiredTimestamp(endpoint, 'updatedAt'),
    lastSuccessfulDeliveryAt: null,
    mostRecentFailureAt: null
  };
}

function invalidId(id: string): void {
  if (!Types.ObjectId.isValid(id)) {
    throw new AppError(400, 'invalid_id', 'A valid endpoint ID is required.');
  }
}

async function updatePausedEvents(
  endpointId: Types.ObjectId,
  userId: Types.ObjectId,
  paused: boolean
): Promise<void> {
  await EventModel.updateMany(
    paused
      ? { endpointId, userId, status: { $in: ['pending', 'retrying'] } }
      : { endpointId, userId, status: 'paused' },
    paused
      ? { $set: { status: 'paused', nextAttemptAt: null } }
      : { $set: { status: 'pending', nextAttemptAt: new Date() } }
  );
}

async function failPausedEvents(endpointId: Types.ObjectId, userId: Types.ObjectId): Promise<void> {
  await EventModel.updateMany(
    { endpointId, userId, status: 'paused' },
    { $set: { status: 'failed', lastError: 'The endpoint is disabled.', nextAttemptAt: null } }
  );
}

export async function createEndpoint(
  userId: string,
  input: EndpointInput
): Promise<{ endpoint: SafeEndpoint; secret: string }> {
  const secret = randomBytes(32).toString('base64url');
  const endpoint = await EndpointModel.create({
    userId: new Types.ObjectId(userId),
    name: input.name,
    url: input.url,
    secret: encryptEndpointSecret(secret, env.ENDPOINT_ENCRYPTION_KEY),
    enabled: true,
    paused: false
  });

  return { endpoint: toSafeEndpoint(endpoint), secret };
}

export async function listEndpoints(userId: string): Promise<SafeEndpoint[]> {
  const endpoints = await EndpointModel.find({
    userId: new Types.ObjectId(userId),
    deletedAt: null
  }).sort({ createdAt: -1 });
  if (endpoints.length === 0) return [];
  const summaries = await DeliveryAttemptModel.aggregate<{
    _id: Types.ObjectId;
    lastSuccessfulDeliveryAt: Date | null;
    mostRecentFailureAt: Date | null;
  }>([
    { $match: { endpointId: { $in: endpoints.map((endpoint) => endpoint._id) } } },
    {
      $lookup: {
        from: 'events',
        localField: 'eventId',
        foreignField: '_id',
        as: 'event'
      }
    },
    { $unwind: '$event' },
    { $match: { 'event.userId': new Types.ObjectId(userId) } },
    {
      $group: {
        _id: '$endpointId',
        lastSuccessfulDeliveryAt: {
          $max: { $cond: [{ $eq: ['$status', 'succeeded'] }, '$attemptedAt', null] }
        },
        mostRecentFailureAt: {
          $max: { $cond: [{ $eq: ['$status', 'failed'] }, '$attemptedAt', null] }
        }
      }
    }
  ]);
  const summaryByEndpoint = new Map(
    summaries.map((summary) => [summary._id.toString(), summary])
  );
  return endpoints.map((endpoint) => {
    const safeEndpoint = toSafeEndpoint(endpoint);
    const summary = summaryByEndpoint.get(endpoint._id.toString());
    return {
      ...safeEndpoint,
      lastSuccessfulDeliveryAt: summary?.lastSuccessfulDeliveryAt ?? null,
      mostRecentFailureAt: summary?.mostRecentFailureAt ?? null
    };
  });
}

export async function getEndpoint(userId: string, id: string): Promise<SafeEndpoint> {
  invalidId(id);
  const endpoint = await EndpointModel.findOne({
    _id: id,
    userId: new Types.ObjectId(userId),
    deletedAt: null
  });
  if (!endpoint) {
    throw new AppError(404, 'endpoint_not_found', 'The requested endpoint was not found.');
  }
  return toSafeEndpoint(endpoint);
}

export async function updateEndpoint(
  userId: string,
  id: string,
  input: EndpointUpdate
): Promise<SafeEndpoint> {
  invalidId(id);
  const updateFields = {
    ...input,
    ...(input.enabled === false ? { paused: false } : {})
  };
  const endpoint = await EndpointModel.findOneAndUpdate(
    { _id: id, userId: new Types.ObjectId(userId), deletedAt: null },
    { $set: updateFields },
    { returnDocument: 'after', runValidators: true }
  );
  if (!endpoint) {
    throw new AppError(404, 'endpoint_not_found', 'The requested endpoint was not found.');
  }
  const ownerId = new Types.ObjectId(userId);
  if (input.paused !== undefined && endpoint.enabled) {
    await updatePausedEvents(endpoint._id, ownerId, input.paused);
  } else if (input.enabled === false) {
    await failPausedEvents(endpoint._id, ownerId);
  }
  return toSafeEndpoint(endpoint);
}

export async function setEndpointPaused(
  userId: string,
  id: string,
  paused: boolean
): Promise<SafeEndpoint> {
  invalidId(id);
  const ownerId = new Types.ObjectId(userId);
  const endpoint = await EndpointModel.findOneAndUpdate(
    { _id: id, userId: ownerId, deletedAt: null, enabled: true },
    { $set: { paused } },
    { returnDocument: 'after', runValidators: true }
  );
  if (!endpoint) {
    const existing = await EndpointModel.findOne({ _id: id, userId: ownerId, deletedAt: null });
    if (!existing) {
      throw new AppError(404, 'endpoint_not_found', 'The requested endpoint was not found.');
    }
    throw new AppError(409, 'endpoint_disabled', 'Enable the endpoint before changing its pause state.');
  }

  await updatePausedEvents(endpoint._id, ownerId, paused);
  return toSafeEndpoint(endpoint);
}

export async function deleteEndpoint(userId: string, id: string): Promise<void> {
  invalidId(id);
  const endpoint = await EndpointModel.findOneAndUpdate(
    { _id: id, userId: new Types.ObjectId(userId), deletedAt: null },
    { $set: { enabled: false, paused: false, deletedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (!endpoint) {
    throw new AppError(404, 'endpoint_not_found', 'The requested endpoint was not found.');
  }
  await failPausedEvents(endpoint._id, new Types.ObjectId(userId));
}
