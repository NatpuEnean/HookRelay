import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { EndpointModel } from '../models/Endpoint.js';
import type { EncryptedSecret } from '../utils/secretEncryption.js';
import { decryptEndpointSecret } from '../utils/secretEncryption.js';
import { signDeliveryRequest } from '../utils/deliverySignature.js';
import {
  beginDeliveryAttempt,
  completeDeliveryAttempt,
  retryPolicy,
  transitionProcessingEvent,
  type ProcessingEvent
} from './deliveryStateService.js';
import { sendWebhookRequest, type HttpDeliveryResult } from './httpDelivery.js';
import {
  DestinationResolutionError,
  resolveSafeDestination,
  UnsafeDestinationError,
  type SafeDestination
} from './ssrfGuard.js';

export interface DeliveryDependencies {
  resolveDestination: (url: string) => Promise<SafeDestination>;
  sendRequest: (
    destination: SafeDestination,
    rawBody: string,
    headers: Record<string, string>
  ) => Promise<HttpDeliveryResult>;
  decryptSecret: (secret: EncryptedSecret) => string;
  now: () => Date;
  random: () => number;
}

const defaultDependencies: DeliveryDependencies = {
  resolveDestination: (url) => resolveSafeDestination(url),
  sendRequest: (destination, body, headers) =>
    sendWebhookRequest(destination, body, headers, {
      connectionTimeoutMs: env.DELIVERY_CONNECTION_TIMEOUT_MS,
      requestTimeoutMs: env.DELIVERY_REQUEST_TIMEOUT_MS,
      responseBodyMaxBytes: env.DELIVERY_RESPONSE_BODY_MAX_BYTES
    }),
  decryptSecret: (secret) => decryptEndpointSecret(secret, env.ENDPOINT_ENCRYPTION_KEY),
  now: () => new Date(),
  random: Math.random
};

async function failWithoutAttempt(
  eventId: Types.ObjectId,
  workerId: string,
  message: string,
  now: Date
): Promise<void> {
  await transitionProcessingEvent(eventId, workerId, 'failed', now, {
    lastError: message
  });
}

export async function processClaimedEvent(
  event: ProcessingEvent,
  workerId: string,
  dependencies: DeliveryDependencies = defaultDependencies
): Promise<void> {
  const eventId = event._id;
  const initialTime = dependencies.now();

  if (event.attemptCount >= retryPolicy.maxAttempts) {
    await failWithoutAttempt(eventId, workerId, 'Maximum delivery attempts reached.', initialTime);
    return;
  }

  const endpoint = await EndpointModel.findById(event.endpointId).select('+secret');
  if (!endpoint) {
    await failWithoutAttempt(eventId, workerId, 'The endpoint no longer exists.', dependencies.now());
    return;
  }
  if (!endpoint.enabled || endpoint.deletedAt) {
    await failWithoutAttempt(eventId, workerId, 'The endpoint is disabled.', dependencies.now());
    return;
  }
  if (endpoint.paused) {
    await transitionProcessingEvent(eventId, workerId, 'paused', dependencies.now());
    return;
  }

  let secret: string;
  try {
    secret = dependencies.decryptSecret(endpoint.secret);
  } catch {
    await failWithoutAttempt(eventId, workerId, 'The endpoint secret could not be decrypted.', dependencies.now());
    return;
  }

  const resolutionStartedAt = dependencies.now();
  let destination: SafeDestination;
  try {
    destination = await dependencies.resolveDestination(endpoint.url);
  } catch (error) {
    if (error instanceof UnsafeDestinationError) {
      await failWithoutAttempt(eventId, workerId, error.message, dependencies.now());
      return;
    }

    if (!(error instanceof DestinationResolutionError)) throw error;
    const attemptStartedAt = dependencies.now();
    const attemptNumber = await beginDeliveryAttempt(
      event,
      workerId,
      attemptStartedAt,
      resolutionStartedAt
    );
    if (attemptNumber === null) return;
    await completeDeliveryAttempt(
      eventId,
      workerId,
      attemptNumber,
      {
        status: 'failed',
        attemptedAt: resolutionStartedAt,
        duration: Math.max(0, dependencies.now().getTime() - resolutionStartedAt.getTime()),
        errorMessage: 'Endpoint DNS resolution failed.'
      },
      dependencies.now(),
      dependencies.random
    );
    return;
  }

  const attemptStartedAt = dependencies.now();
  const attemptNumber = await beginDeliveryAttempt(event, workerId, attemptStartedAt);
  if (attemptNumber === null) return;

  const createdAt = event.get('createdAt');
  if (!(createdAt instanceof Date)) {
    await completeDeliveryAttempt(
      eventId,
      workerId,
      attemptNumber,
      {
        status: 'failed',
        attemptedAt: attemptStartedAt,
        duration: Math.max(0, dependencies.now().getTime() - attemptStartedAt.getTime()),
        errorMessage: 'Event creation timestamp is missing.',
        permanentFailure: true
      },
      dependencies.now(),
      dependencies.random
    );
    return;
  }

  const stableEventId =
    event.sourceEventId instanceof Types.ObjectId ? event.sourceEventId : eventId;
  const rawBody = JSON.stringify({
    id: stableEventId.toString(),
    eventType: event.eventType,
    createdAt: createdAt.toISOString(),
    payload: event.payload
  });
  const timestamp = Math.floor(attemptStartedAt.getTime() / 1000).toString();
  const headers = {
    'content-type': 'application/json',
    'x-hookrelay-event-id': stableEventId.toString(),
    'x-hookrelay-event-type': event.eventType,
    'x-hookrelay-timestamp': timestamp,
    'x-hookrelay-signature': signDeliveryRequest(secret, timestamp, rawBody)
  };

  let response: HttpDeliveryResult;
  try {
    response = await dependencies.sendRequest(destination, rawBody, headers);
  } catch (error) {
    const timedOut =
      error instanceof Error &&
      (error.message.includes('timed out') || error.name === 'TimeoutError');
    await completeDeliveryAttempt(
      eventId,
      workerId,
      attemptNumber,
      {
        status: 'failed',
        attemptedAt: attemptStartedAt,
        duration: Math.max(0, dependencies.now().getTime() - attemptStartedAt.getTime()),
        errorMessage: timedOut ? 'Webhook request timed out.' : 'Webhook connection failed.'
      },
      dependencies.now(),
      dependencies.random
    );
    return;
  }

  const successful = response.responseStatus >= 200 && response.responseStatus < 300;
  const permanentRedirect = response.responseStatus >= 300 && response.responseStatus < 400;
  await completeDeliveryAttempt(
    eventId,
    workerId,
    attemptNumber,
    {
      status: successful ? 'succeeded' : 'failed',
      attemptedAt: attemptStartedAt,
      duration: Math.max(0, dependencies.now().getTime() - attemptStartedAt.getTime()),
      responseStatus: response.responseStatus,
      responseBody: response.responseBody,
      ...(successful
        ? {}
        : {
            errorMessage: permanentRedirect
              ? 'Redirect responses are not followed.'
              : `Webhook endpoint returned HTTP ${response.responseStatus}.`,
            ...(permanentRedirect ? { permanentFailure: true } : {})
          })
    },
    dependencies.now(),
    dependencies.random
  );
}
