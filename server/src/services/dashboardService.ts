import { Types } from 'mongoose';
import { DeliveryAttemptModel } from '../models/DeliveryAttempt.js';
import { EndpointModel } from '../models/Endpoint.js';
import { EventModel } from '../models/Event.js';

const METRIC_WINDOW_DAYS = 30;
const RECENT_ACTIVITY_LIMIT = 12;

export async function getDashboardMetrics(userId: string): Promise<{
  windowDays: number;
  events: {
    total: number;
    delivered: number;
    failed: number;
    pending: number;
    retrying: number;
    paused: number;
    processing: number;
    deliverySuccessRate: number;
    averageDeliveryLatencyMs: number | null;
  };
  endpoints: { total: number; enabled: number };
  recentActivity: Array<{
    eventId: string;
    eventType: string;
    endpointId: string;
    attemptNumber: number;
    status: string;
    responseStatus: number | null;
    errorMessage: string | null;
    duration: number;
    attemptedAt: Date;
  }>;
}> {
  const ownerId = new Types.ObjectId(userId);
  const windowStart = new Date(Date.now() - METRIC_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const [eventGroups, endpointCounts, latency, recentActivity] = await Promise.all([
    EventModel.aggregate<{ _id: string; count: number }>([
      {
        $match: {
          userId: ownerId,
          replayOf: { $exists: false },
          createdAt: { $gte: windowStart }
        }
      },
      { $group: { _id: '$status', count: { $sum: 1 } } }
    ]),
    EndpointModel.aggregate<{ total: number; enabled: number }>([
      { $match: { userId: ownerId, deletedAt: null } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          enabled: { $sum: { $cond: ['$enabled', 1, 0] } }
        }
      }
    ]),
    DeliveryAttemptModel.aggregate<{ averageDuration: number | null }>([
      { $match: { status: 'succeeded', attemptedAt: { $gte: windowStart } } },
      {
        $lookup: {
          from: 'events',
          localField: 'eventId',
          foreignField: '_id',
          as: 'event'
        }
      },
      { $unwind: '$event' },
      { $match: { 'event.userId': ownerId } },
      { $group: { _id: null, averageDuration: { $avg: '$duration' } } }
    ]),
    DeliveryAttemptModel.aggregate<{
      eventId: Types.ObjectId;
      eventType: string;
      endpointId: Types.ObjectId;
      attemptNumber: number;
      status: string;
      responseStatus?: number;
      errorMessage?: string;
      duration: number;
      attemptedAt: Date;
    }>([
      { $match: { attemptedAt: { $gte: windowStart } } },
      {
        $lookup: {
          from: 'events',
          localField: 'eventId',
          foreignField: '_id',
          as: 'event'
        }
      },
      { $unwind: '$event' },
      { $match: { 'event.userId': ownerId } },
      { $sort: { attemptedAt: -1 } },
      { $limit: RECENT_ACTIVITY_LIMIT },
      {
        $project: {
          eventId: { $ifNull: ['$event.sourceEventId', '$event._id'] },
          eventType: '$event.eventType',
          endpointId: 1,
          attemptNumber: 1,
          status: 1,
          responseStatus: 1,
          errorMessage: 1,
          duration: 1,
          attemptedAt: 1
        }
      }
    ])
  ]);
  const counts = new Map(eventGroups.map(({ _id, count }) => [_id, count]));
  const delivered = counts.get('delivered') ?? 0;
  const failed = counts.get('failed') ?? 0;
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  const endpoints = endpointCounts[0] ?? { total: 0, enabled: 0 };

  return {
    windowDays: METRIC_WINDOW_DAYS,
    events: {
      total,
      delivered,
      failed,
      pending: counts.get('pending') ?? 0,
      retrying: counts.get('retrying') ?? 0,
      paused: counts.get('paused') ?? 0,
      processing: counts.get('processing') ?? 0,
      deliverySuccessRate: delivered + failed > 0 ? delivered / (delivered + failed) : 0,
      averageDeliveryLatencyMs:
        latency[0]?.averageDuration === undefined || latency[0]?.averageDuration === null
          ? null
          : Math.round(latency[0].averageDuration)
    },
    endpoints,
    recentActivity: recentActivity.map((activity) => ({
      eventId: activity.eventId.toString(),
      eventType: activity.eventType,
      endpointId: activity.endpointId.toString(),
      attemptNumber: activity.attemptNumber,
      status: activity.status,
      responseStatus: activity.responseStatus ?? null,
      errorMessage: activity.errorMessage ?? null,
      duration: activity.duration,
      attemptedAt: activity.attemptedAt
    }))
  };
}
