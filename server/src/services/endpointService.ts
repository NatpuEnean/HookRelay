import { randomBytes } from 'node:crypto';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { EndpointModel, type Endpoint } from '../models/Endpoint.js';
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
}

export interface SafeEndpoint {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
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
    createdAt: requiredTimestamp(endpoint, 'createdAt'),
    updatedAt: requiredTimestamp(endpoint, 'updatedAt')
  };
}

function invalidId(id: string): void {
  if (!Types.ObjectId.isValid(id)) {
    throw new AppError(400, 'invalid_id', 'A valid endpoint ID is required.');
  }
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
    enabled: true
  });

  return { endpoint: toSafeEndpoint(endpoint), secret };
}

export async function listEndpoints(userId: string): Promise<SafeEndpoint[]> {
  const endpoints = await EndpointModel.find({
    userId: new Types.ObjectId(userId),
    deletedAt: null
  }).sort({ createdAt: -1 });
  return endpoints.map(toSafeEndpoint);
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
  const endpoint = await EndpointModel.findOneAndUpdate(
    { _id: id, userId: new Types.ObjectId(userId), deletedAt: null },
    { $set: input },
    { new: true, runValidators: true }
  );
  if (!endpoint) {
    throw new AppError(404, 'endpoint_not_found', 'The requested endpoint was not found.');
  }
  return toSafeEndpoint(endpoint);
}

export async function deleteEndpoint(userId: string, id: string): Promise<void> {
  invalidId(id);
  const endpoint = await EndpointModel.findOneAndUpdate(
    { _id: id, userId: new Types.ObjectId(userId), deletedAt: null },
    { $set: { enabled: false, deletedAt: new Date() } },
    { new: true }
  );
  if (!endpoint) {
    throw new AppError(404, 'endpoint_not_found', 'The requested endpoint was not found.');
  }
}
