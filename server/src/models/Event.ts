import { model, Schema, Types } from 'mongoose';

export type EventStatus = 'pending' | 'processing' | 'retrying' | 'paused' | 'delivered' | 'failed';

export interface Event {
  userId: Types.ObjectId;
  endpointId: Types.ObjectId;
  eventType: string;
  payload: Record<string, unknown>;
  status: EventStatus;
  idempotencyKey?: string;
  replayOf?: Types.ObjectId;
  sourceEventId?: Types.ObjectId;
  replayInitiatedBy?: Types.ObjectId;
  replayInitiatedAt?: Date;
  activeReplayId?: Types.ObjectId;
  activeReplayLeaseUntil?: Date;
  attemptCount: number;
  nextAttemptAt: Date | null;
  lockedBy?: string;
  lockedAt?: Date;
  leaseExpiresAt?: Date;
  lastError?: string;
}

const eventSchema = new Schema<Event>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    endpointId: { type: Schema.Types.ObjectId, ref: 'Endpoint', required: true },
    eventType: { type: String, required: true, trim: true, minlength: 1, maxlength: 200 },
    payload: {
      type: Schema.Types.Mixed,
      required: true,
      validate: {
        validator: (value: unknown) =>
          typeof value === 'object' && value !== null && !Array.isArray(value),
        message: 'Event payload must be a JSON object.'
      }
    },
    status: {
      type: String,
      enum: ['pending', 'processing', 'retrying', 'paused', 'delivered', 'failed'],
      default: 'pending',
      required: true
    },
    idempotencyKey: { type: String, trim: true, minlength: 1, maxlength: 255 },
    replayOf: { type: Schema.Types.ObjectId, ref: 'Event' },
    sourceEventId: { type: Schema.Types.ObjectId, ref: 'Event' },
    replayInitiatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    replayInitiatedAt: { type: Date },
    activeReplayId: { type: Schema.Types.ObjectId, ref: 'Event' },
    activeReplayLeaseUntil: { type: Date },
    attemptCount: { type: Number, min: 0, default: 0, required: true },
    nextAttemptAt: { type: Date, default: null },
    lockedBy: { type: String, maxlength: 128 },
    lockedAt: { type: Date },
    leaseExpiresAt: { type: Date },
    lastError: { type: String, maxlength: 2000 }
  },
  { timestamps: true }
);

eventSchema.index(
  { userId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } }
  }
);
eventSchema.index({ endpointId: 1, createdAt: -1 });
eventSchema.index({ status: 1, nextAttemptAt: 1 });
eventSchema.index({ status: 1, leaseExpiresAt: 1 });
eventSchema.index({ replayOf: 1, createdAt: -1 });
eventSchema.index({ userId: 1, createdAt: -1, status: 1 });

export const EventModel = model<Event>('Event', eventSchema);