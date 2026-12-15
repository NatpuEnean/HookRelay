import { Types } from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '../src/config/env.js';
import { DeliveryAttemptModel, type DeliveryAttemptStatus } from '../src/models/DeliveryAttempt.js';
import { EndpointModel } from '../src/models/Endpoint.js';
import { EventModel } from '../src/models/Event.js';
import {
  processClaimedEvent,
  type DeliveryDependencies
} from '../src/services/deliveryService.js';
import { transitionProcessingEvent } from '../src/services/deliveryStateService.js';
import { claimNextEvent } from '../src/services/eventClaimService.js';
import { createWorkerLoop } from '../src/services/workerLoop.js';
import { DestinationResolutionError, UnsafeDestinationError } from '../src/services/ssrfGuard.js';
import { verifyDeliverySignature } from '../src/utils/deliverySignature.js';

const eventId = new Types.ObjectId();
const endpointId = new Types.ObjectId();
const ownerId = new Types.ObjectId();
const workerId = 'worker-test-1';
const secret = 'delivery-secret-material';
const createdAt = new Date('2026-12-13T23:00:00.000Z');
const now = new Date('2026-12-14T00:00:00.000Z');
const safeDestination = {
  url: new URL('https://hooks.example.test/v1?source=hookrelay'),
  hostname: 'hooks.example.test',
  address: { address: '8.8.8.8', family: 4 as const }
};

function processingEvent(attemptCount = 0, owner = workerId): InstanceType<typeof EventModel> {
  const event = new EventModel({
    _id: eventId,
    userId: ownerId,
    endpointId,
    eventType: 'order.created',
    payload: { orderId: 'ORD-1', amount: 1499 },
    status: 'processing',
    attemptCount,
    nextAttemptAt: null,
    lockedBy: owner,
    lockedAt: now,
    leaseExpiresAt: new Date(now.getTime() + env.WORKER_LEASE_MS)
  });
  event.set('createdAt', createdAt);
  return event;
}

function endpoint(enabled = true): InstanceType<typeof EndpointModel> {
  return new EndpointModel({
    _id: endpointId,
    userId: ownerId,
    name: 'Orders',
    url: 'https://hooks.example.test/v1?source=hookrelay',
    enabled,
    deletedAt: null,
    secret: { iv: 'aXY=', authTag: 'dGFn', ciphertext: 'Y2lwaGVydGV4dA==' }
  });
}

function attempt(status: DeliveryAttemptStatus, attemptNumber = 1): InstanceType<typeof DeliveryAttemptModel> {
  return new DeliveryAttemptModel({
    eventId,
    endpointId,
    attemptNumber,
    status,
    duration: 0,
    attemptedAt: now
  });
}

function dependencies(
  overrides: Partial<DeliveryDependencies> = {}
): DeliveryDependencies {
  return {
    resolveDestination: vi.fn().mockResolvedValue(safeDestination),
    sendRequest: vi.fn().mockResolvedValue({ responseStatus: 204, responseBody: '' }),
    decryptSecret: vi.fn().mockReturnValue(secret),
    now: vi.fn().mockReturnValue(now),
    random: vi.fn().mockReturnValue(0.5),
    ...overrides
  };
}

function mockEndpointLookup(value: InstanceType<typeof EndpointModel> | null): void {
  vi.spyOn(EndpointModel, 'findById').mockReturnValue({
    select: vi.fn().mockResolvedValue(value)
  } as never);
}

function mockAttemptStartAndFinish(
  event: InstanceType<typeof EventModel>,
  finalStatus: DeliveryAttemptStatus
) {
  const eventUpdates = vi
    .spyOn(EventModel, 'findOneAndUpdate')
    .mockResolvedValueOnce(processingEvent(1) as never)
    .mockResolvedValueOnce(event as never);
  vi.spyOn(DeliveryAttemptModel, 'create').mockResolvedValue(attempt('started') as never);
  const attemptUpdates = vi
    .spyOn(DeliveryAttemptModel, 'findOneAndUpdate')
    .mockResolvedValueOnce(attempt(finalStatus) as never);
  return { eventUpdates, attemptUpdates };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('webhook delivery', () => {
  it('sends the stable event body and signed delivery headers on 2xx', async () => {
    mockEndpointLookup(endpoint());
    const { eventUpdates } = mockAttemptStartAndFinish(processingEvent(1), 'succeeded');
    const sendRequest = vi.fn().mockResolvedValue({
      responseStatus: 202,
      responseBody: 'accepted'
    });

    const deps = dependencies({ sendRequest });

    await processClaimedEvent(processingEvent(), workerId, deps);

    expect(sendRequest).toHaveBeenCalledTimes(1);
    const [destination, rawBody, headers] = sendRequest.mock.calls[0] as [
      typeof safeDestination,
      string,
      Record<string, string>
    ];
    expect(destination).toBe(safeDestination);
    expect(JSON.parse(rawBody)).toEqual({
      id: eventId.toString(),
      eventType: 'order.created',
      createdAt: createdAt.toISOString(),
      payload: { orderId: 'ORD-1', amount: 1499 }
    });
    expect(headers).toMatchObject({
      'content-type': 'application/json',
      'x-hookrelay-event-id': eventId.toString(),
      'x-hookrelay-event-type': 'order.created',
      'x-hookrelay-timestamp': String(Math.floor(now.getTime() / 1000))
    });
    expect(
      verifyDeliverySignature(
        secret,
        headers['x-hookrelay-timestamp']!,
        rawBody,
        headers['x-hookrelay-signature']!
      )
    ).toBe(true);
    expect(eventUpdates.mock.calls[1]?.[1]).toMatchObject({
      $set: { status: 'delivered', nextAttemptAt: null }
    });
    expect(eventUpdates.mock.calls[1]?.[0]).toMatchObject({
      _id: eventId,
      status: 'processing',
      lockedBy: workerId,
      leaseExpiresAt: { $gt: now }
    });
  });

  it('uses the original event identity for a replay execution delivery', async () => {
    mockEndpointLookup(endpoint());
    const event = processingEvent(0);
    const originalEventId = new Types.ObjectId();
    event.sourceEventId = originalEventId;
    mockAttemptStartAndFinish(processingEvent(1), 'succeeded');
    const sendRequest = vi.fn().mockResolvedValue({ responseStatus: 200, responseBody: '' });

    await processClaimedEvent(event, workerId, dependencies({ sendRequest }));

    const [, rawBody, headers] = sendRequest.mock.calls[0] as [
      typeof safeDestination,
      string,
      Record<string, string>
    ];
    expect(JSON.parse(rawBody).id).toBe(originalEventId.toString());
    expect(headers['x-hookrelay-event-id']).toBe(originalEventId.toString());
  });

  it.each([400, 500])('schedules an HTTP %s response for retry', async (status) => {
    mockEndpointLookup(endpoint());
    const { eventUpdates, attemptUpdates } = mockAttemptStartAndFinish(
      processingEvent(1),
      'failed'
    );
    const deps = dependencies({
      sendRequest: vi.fn().mockResolvedValue({
        responseStatus: status,
        responseBody: 'bounded response'
      })
    });

    await processClaimedEvent(processingEvent(), workerId, deps);

    expect(attemptUpdates.mock.calls[0]?.[1]).toMatchObject({
      $set: {
        status: 'failed',
        responseStatus: status,
        responseBody: 'bounded response',
        permanentFailure: false
      }
    });
    expect(eventUpdates.mock.calls[1]?.[1]).toMatchObject({
      $set: { status: 'retrying', nextAttemptAt: new Date(now.getTime() + 1000) }
    });
  });

  it('marks a redirect permanently failed and never follows it', async () => {
    mockEndpointLookup(endpoint());
    const { eventUpdates, attemptUpdates } = mockAttemptStartAndFinish(
      processingEvent(1),
      'failed'
    );
    const sendRequest = vi.fn().mockResolvedValue({
      responseStatus: 302,
      responseBody: 'redirect'
    });

    await processClaimedEvent(
      processingEvent(),
      workerId,
      dependencies({ sendRequest })
    );

    expect(sendRequest).toHaveBeenCalledTimes(1);
    expect(attemptUpdates.mock.calls[0]?.[1]).toMatchObject({
      $set: { status: 'failed', permanentFailure: true, errorMessage: 'Redirect responses are not followed.' },
      $unset: { retryAt: 1 }
    });
    expect(eventUpdates.mock.calls[1]?.[1]).toMatchObject({
      $set: { status: 'failed', nextAttemptAt: null }
    });
  });

  it.each([
    ['connection refused', new Error('connect ECONNREFUSED')],
    ['request timeout', new Error('Webhook request timed out.')]
  ])('retries a %s', async (_label, error) => {
    mockEndpointLookup(endpoint());
    const { eventUpdates, attemptUpdates } = mockAttemptStartAndFinish(
      processingEvent(1),
      'failed'
    );

    await processClaimedEvent(
      processingEvent(),
      workerId,
      dependencies({ sendRequest: vi.fn().mockRejectedValue(error) })
    );

    expect(attemptUpdates.mock.calls[0]?.[1]).toMatchObject({
      $set: { status: 'failed', errorMessage: expect.stringMatching(/connection failed|timed out/) }
    });
    expect(eventUpdates.mock.calls[1]?.[1]).toMatchObject({
      $set: { status: 'retrying' }
    });
  });

  it('records DNS failures as retryable attempts without making an HTTP request', async () => {
    mockEndpointLookup(endpoint());
    const { eventUpdates, attemptUpdates } = mockAttemptStartAndFinish(
      processingEvent(1),
      'failed'
    );
    const sendRequest = vi.fn();

    await processClaimedEvent(
      processingEvent(),
      workerId,
      dependencies({
        resolveDestination: vi.fn().mockRejectedValue(new DestinationResolutionError()),
        sendRequest
      })
    );

    expect(sendRequest).not.toHaveBeenCalled();
    expect(attemptUpdates.mock.calls[0]?.[1]).toMatchObject({
      $set: { status: 'failed', errorMessage: 'Endpoint DNS resolution failed.' }
    });
    expect(eventUpdates.mock.calls[1]?.[1]).toMatchObject({
      $set: { status: 'retrying' }
    });
  });

  it('permanently fails unsafe destinations without making an outbound request', async () => {
    mockEndpointLookup(endpoint());
    const eventUpdates = vi.spyOn(EventModel, 'findOneAndUpdate').mockResolvedValue(
      processingEvent() as never
    );
    const createAttempt = vi.spyOn(DeliveryAttemptModel, 'create');
    const sendRequest = vi.fn();

    await processClaimedEvent(
      processingEvent(),
      workerId,
      dependencies({
        resolveDestination: vi.fn().mockRejectedValue(new UnsafeDestinationError()),
        sendRequest
      })
    );

    expect(sendRequest).not.toHaveBeenCalled();
    expect(createAttempt).not.toHaveBeenCalled();
    expect(eventUpdates.mock.calls[0]?.[1]).toMatchObject({
      $set: { status: 'failed' }
    });
  });

  it('stops after the configured maximum attempt count', async () => {
    mockEndpointLookup(endpoint());
    const { eventUpdates } = mockAttemptStartAndFinish(processingEvent(5), 'failed');

    await processClaimedEvent(
      processingEvent(5),
      workerId,
      dependencies()
    );

    expect(eventUpdates).toHaveBeenCalledTimes(1);
    expect(eventUpdates.mock.calls[0]?.[1]).toMatchObject({
      $set: { status: 'failed', lastError: 'Maximum delivery attempts reached.' }
    });
  });

  it('does not attempt delivery after endpoint deactivation or record a request', async () => {
    mockEndpointLookup(endpoint(false));
    const eventUpdates = vi.spyOn(EventModel, 'findOneAndUpdate').mockResolvedValue(
      processingEvent() as never
    );
    const createAttempt = vi.spyOn(DeliveryAttemptModel, 'create');
    const sendRequest = vi.fn();

    await processClaimedEvent(
      processingEvent(),
      workerId,
      dependencies({ sendRequest })
    );

    expect(createAttempt).not.toHaveBeenCalled();
    expect(sendRequest).not.toHaveBeenCalled();
    expect(eventUpdates.mock.calls[0]?.[1]).toMatchObject({
      $set: { status: 'failed', lastError: 'The endpoint is disabled.' }
    });

  });

  it('holds a claimed event without an attempt while its endpoint is paused', async () => {
    const pausedEndpoint = endpoint();
    pausedEndpoint.paused = true;
    mockEndpointLookup(pausedEndpoint);
    const eventUpdates = vi.spyOn(EventModel, 'findOneAndUpdate').mockResolvedValue(
      processingEvent() as never
    );
    const createAttempt = vi.spyOn(DeliveryAttemptModel, 'create');
    const resolveDestination = vi.fn();
    const sendRequest = vi.fn();

    await processClaimedEvent(
      processingEvent(),
      workerId,
      dependencies({ resolveDestination, sendRequest })
    );

    expect(resolveDestination).not.toHaveBeenCalled();
    expect(sendRequest).not.toHaveBeenCalled();
    expect(createAttempt).not.toHaveBeenCalled();
    expect(eventUpdates.mock.calls[0]?.[1]).toMatchObject({
      $set: { status: 'paused', nextAttemptAt: null },
      $unset: { lockedBy: 1, lockedAt: 1, leaseExpiresAt: 1 }
    });
  });
});

describe('atomic event claiming and lease recovery', () => {
  it('rejects an invalid event transition before writing to MongoDB', async () => {
    const update = vi.spyOn(EventModel, 'findOneAndUpdate');

    await expect(
      transitionProcessingEvent(eventId, workerId, 'pending' as never, now)
    ).rejects.toThrow('Invalid event transition from processing to pending.');

    expect(update).not.toHaveBeenCalled();
  });

  it('allows only one concurrent worker to claim a due event', async () => {
    let status: 'pending' | 'processing' = 'pending';
    let nextAttemptAt = new Date(now.getTime() - 1000);
    const claimSpy = vi.spyOn(EventModel, 'findOneAndUpdate').mockImplementation(((
      filter: { status?: unknown; nextAttemptAt?: { $lte: Date } },
      update: { $set?: { status?: string; lockedBy?: string } }
    ) => {
      if (filter.status === 'processing') return Promise.resolve(null) as never;
      if (
        status !== 'pending' ||
        !filter.nextAttemptAt ||
        nextAttemptAt > filter.nextAttemptAt.$lte
      ) {
        return Promise.resolve(null) as never;
      }
      status = 'processing';
      nextAttemptAt = new Date(now.getTime() + env.WORKER_LEASE_MS);
      return Promise.resolve(processingEvent(0, update.$set?.lockedBy) as never) as never;
    }) as never);

    const [first, second] = await Promise.all([
      claimNextEvent('worker-a', now),
      claimNextEvent('worker-b', now)
    ]);

    expect([first, second].filter(Boolean)).toHaveLength(1);
    expect(claimSpy).toHaveBeenCalledTimes(4);
    const dueClaim = claimSpy.mock.calls.find(
      ([filter]) => typeof filter === 'object' && filter !== null && 'nextAttemptAt' in filter
    );
    expect(dueClaim?.[0]).toMatchObject({
      status: { $in: ['pending', 'retrying'] },
      nextAttemptAt: { $lte: now }
    });
    expect(dueClaim?.[1]).toMatchObject({
      $set: { status: 'processing', lockedBy: 'worker-a' }
    });
  });

  it('releases a crashed lease with no started attempt for immediate rediscovery', async () => {
    const stale = processingEvent(0, 'new-worker');
    const updateSpy = vi
      .spyOn(EventModel, 'findOneAndUpdate')
      .mockResolvedValueOnce(stale as never)
      .mockResolvedValueOnce(stale as never)
      .mockResolvedValueOnce(null);

    const claim = await claimNextEvent('new-worker', now);

    expect(claim).toBeNull();
    expect(updateSpy.mock.calls[0]?.[0]).toMatchObject({
      status: 'processing',
      $or: [{ leaseExpiresAt: { $lte: now } }, { leaseExpiresAt: { $exists: false } }]
    });
    expect(updateSpy.mock.calls[1]?.[1]).toMatchObject({
      $set: { status: 'retrying', nextAttemptAt: now },
      $unset: { lockedBy: 1, lockedAt: 1, leaseExpiresAt: 1 }
    });
  });

  it('records an unknown in-flight attempt as failed and schedules recovery', async () => {
    const stale = processingEvent(1, 'new-worker');
    const attemptUpdate = vi
      .spyOn(DeliveryAttemptModel, 'findOneAndUpdate')
      .mockResolvedValue(attempt('failed') as never);
    vi.spyOn(DeliveryAttemptModel, 'findOne').mockResolvedValue(
      attempt('started') as never
    );
    const eventUpdate = vi
      .spyOn(EventModel, 'findOneAndUpdate')
      .mockResolvedValueOnce(stale as never)
      .mockResolvedValueOnce(stale as never)
      .mockResolvedValueOnce(null);

    await claimNextEvent('new-worker', now);

    expect(attemptUpdate).toHaveBeenCalledWith(
      { eventId, attemptNumber: 1, status: 'started' },
      expect.objectContaining({
        $set: expect.objectContaining({
          status: 'failed',
          errorMessage: 'Worker lease expired before the delivery outcome was recorded.'
        })
      }),
      { returnDocument: 'after', runValidators: true }
    );
    expect(eventUpdate.mock.calls[1]?.[1]).toMatchObject({
      $set: { status: 'retrying' },
      $unset: { lockedBy: 1, lockedAt: 1, leaseExpiresAt: 1 }
    });
  });

  it('marks an event delivered during recovery if success was saved before the worker crashed', async () => {
    const stale = processingEvent(1, 'new-worker');
    vi.spyOn(DeliveryAttemptModel, 'findOne').mockResolvedValue(
      attempt('succeeded') as never
    );
    const eventUpdate = vi
      .spyOn(EventModel, 'findOneAndUpdate')
      .mockResolvedValueOnce(stale as never)
      .mockResolvedValueOnce(stale as never)
      .mockResolvedValueOnce(null);

    await claimNextEvent('new-worker', now);

    expect(eventUpdate.mock.calls[1]?.[1]).toMatchObject({
      $set: { status: 'delivered', nextAttemptAt: null }
    });
  });
});

describe('worker shutdown', () => {
  it('stops claiming after the in-flight delivery has completed', async () => {
    let finishDelivery: (() => void) | undefined;
    const processNext = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finishDelivery = () => resolve(true);
        })
    );
    const worker = createWorkerLoop({
      pollIntervalMs: 1,
      processNext,
      wait: async () => undefined
    });

    const running = worker.run();
    await Promise.resolve();
    worker.stop();
    finishDelivery?.();
    await running;

    expect(processNext).toHaveBeenCalledTimes(1);
  });

  it('wakes an idle poll immediately when shutdown is requested', async () => {
    const processNext = vi.fn().mockResolvedValue(false);
    const wait = vi.fn(
      () =>
        new Promise<void>(() => {
          // Keep the simulated poll asleep until the worker is stopped.
        })
    );
    const worker = createWorkerLoop({
      pollIntervalMs: 60000,
      processNext,
      wait
    });

    const running = worker.run();
    await vi.waitFor(() => expect(wait).toHaveBeenCalledOnce());
    worker.stop();
    await running;

    expect(processNext).toHaveBeenCalledOnce();
  });

  it('does not run two loops when run is called concurrently', async () => {
    let finishDelivery: (() => void) | undefined;
    const processNext = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finishDelivery = () => resolve(true);
        })
    );
    const worker = createWorkerLoop({
      pollIntervalMs: 1,
      processNext,
      wait: async () => undefined
    });

    const first = worker.run();
    const second = worker.run();
    expect(first).toBe(second);
    await Promise.resolve();
    worker.stop();
    finishDelivery?.();
    await first;
    expect(processNext).toHaveBeenCalledTimes(1);
  });
});
