import { Types } from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeliveryAttemptModel } from '../src/models/DeliveryAttempt.js';
import { EndpointModel } from '../src/models/Endpoint.js';
import { EventModel } from '../src/models/Event.js';
import { getDashboardMetrics } from '../src/services/dashboardService.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('dashboard metrics', () => {
  it('derives owner-scoped state counts, latency, endpoints, and recent activity from aggregations', async () => {
    const userId = new Types.ObjectId();
    const eventId = new Types.ObjectId();
    const endpointId = new Types.ObjectId();
    const eventAggregate = vi.spyOn(EventModel, 'aggregate').mockResolvedValue([
      { _id: 'delivered', count: 8 },
      { _id: 'failed', count: 2 },
      { _id: 'pending', count: 3 },
      { _id: 'retrying', count: 1 },
      { _id: 'processing', count: 1 }
    ] as never);
    vi.spyOn(EndpointModel, 'aggregate').mockResolvedValue([
      { total: 4, enabled: 3 }
    ] as never);
    vi.spyOn(DeliveryAttemptModel, 'aggregate')
      .mockResolvedValueOnce([{ averageDuration: 125.4 }] as never)
      .mockResolvedValueOnce([{
        eventId,
        eventType: 'order.created',
        endpointId,
        attemptNumber: 2,
        status: 'succeeded',
        responseStatus: 204,
        duration: 125,
        attemptedAt: new Date('2026-12-14T00:00:00.000Z')
      }] as never);

    const result = await getDashboardMetrics(userId.toString());

    expect(result.windowDays).toBe(30);
    expect(result.events).toMatchObject({
      total: 15,
      delivered: 8,
      failed: 2,
      pending: 3,
      retrying: 1,
      processing: 1,
      deliverySuccessRate: 0.8,
      averageDeliveryLatencyMs: 125
    });
    expect(result.endpoints).toEqual({ total: 4, enabled: 3 });
    expect(result.recentActivity[0]).toMatchObject({
      eventId: eventId.toString(),
      eventType: 'order.created',
      endpointId: endpointId.toString(),
      status: 'succeeded'
    });
    expect(eventAggregate.mock.calls[0]?.[0]?.[0]).toMatchObject({
      $match: { userId, replayOf: { $exists: false } }
    });
  });
});
