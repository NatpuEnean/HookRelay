import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { EndpointModel } from '../models/Endpoint.js';
import { EndpointTestModel } from '../models/EndpointTest.js';
import { decryptEndpointSecret } from '../utils/secretEncryption.js';
import { signDeliveryRequest } from '../utils/deliverySignature.js';
import { AppError } from '../utils/AppError.js';
import { sendWebhookRequest } from './httpDelivery.js';
import {
  DestinationResolutionError,
  resolveSafeDestination,
  UnsafeDestinationError
} from './ssrfGuard.js';

export interface EndpointTestResult {
  id: string;
  status: 'succeeded' | 'failed';
  responseStatus: number | null;
  errorMessage: string | null;
  duration: number;
  attemptedAt: Date;
}

function getNetworkErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

export async function testEndpoint(userId: string, endpointId: string): Promise<EndpointTestResult> {
  if (!Types.ObjectId.isValid(endpointId)) {
    throw new AppError(400, 'invalid_id', 'A valid endpoint ID is required.');
  }
  const endpoint = await EndpointModel.findOne({
    _id: endpointId,
    userId: new Types.ObjectId(userId),
    deletedAt: null
  }).select('+secret');
  if (!endpoint) {
    throw new AppError(404, 'endpoint_not_found', 'The requested endpoint was not found.');
  }
  if (!endpoint.enabled) {
    throw new AppError(409, 'endpoint_disabled', 'Disabled endpoints cannot be tested.');
  }

  const id = randomUUID();
  const attemptedAt = new Date();
  const rawBody = JSON.stringify({
    id,
    eventType: 'hookrelay.endpoint.test',
    createdAt: attemptedAt.toISOString(),
    payload: { test: true }
  });
  let responseStatus: number | undefined;
  let errorMessage: string | undefined;
  let status: EndpointTestResult['status'] = 'failed';
  const startedAt = Date.now();

  try {
    const destination = await resolveSafeDestination(endpoint.url);
    const secret = decryptEndpointSecret(endpoint.secret, env.ENDPOINT_ENCRYPTION_KEY);
    const timestamp = Math.floor(attemptedAt.getTime() / 1000).toString();
    const result = await sendWebhookRequest(
      destination,
      rawBody,
      {
        'content-type': 'application/json',
        'x-hookrelay-event-id': id,
        'x-hookrelay-event-type': 'hookrelay.endpoint.test',
        'x-hookrelay-timestamp': timestamp,
        'x-hookrelay-signature': signDeliveryRequest(secret, timestamp, rawBody)
      },
      {
        connectionTimeoutMs: env.DELIVERY_CONNECTION_TIMEOUT_MS,
        requestTimeoutMs: env.DELIVERY_REQUEST_TIMEOUT_MS,
        responseBodyMaxBytes: env.DELIVERY_RESPONSE_BODY_MAX_BYTES
      }
    );
    responseStatus = result.responseStatus;
    status = responseStatus >= 200 && responseStatus < 300 ? 'succeeded' : 'failed';
    if (status === 'failed') {
      errorMessage = `Webhook endpoint returned HTTP ${responseStatus}.`;
    }
  } catch (error) {
    if (error instanceof UnsafeDestinationError) {
      errorMessage = 'Endpoint destination is blocked by the outbound network policy.';
    } else if (error instanceof DestinationResolutionError) {
      errorMessage = 'Endpoint DNS resolution failed.';
    } else if (error instanceof Error && error.message.includes('timed out')) {
      errorMessage = 'Webhook request timed out.';
    } else if (
      error instanceof Error &&
      error.message === 'Webhook response was interrupted.'
    ) {
      errorMessage = 'Webhook connection failed.';
    } else if (/^(EAI_|ENOTFOUND|ECONN|ETIMEDOUT|EHOST|ENET|EPIPE|ERR_TLS|ERR_SSL|CERT)/.test(getNetworkErrorCode(error) ?? '')) {
      errorMessage = 'Webhook connection failed.';
    } else {
      throw error;
    }
  }

  const duration = Math.max(0, Date.now() - startedAt);
  const saved = await EndpointTestModel.create({
    userId: new Types.ObjectId(userId),
    endpointId: endpoint._id,
    status,
    ...(responseStatus === undefined ? {} : { responseStatus }),
    ...(errorMessage ? { errorMessage } : {}),
    duration,
    attemptedAt
  });

  return {
    id: saved._id.toString(),
    status,
    responseStatus: responseStatus ?? null,
    errorMessage: errorMessage ?? null,
    duration,
    attemptedAt
  };
}
