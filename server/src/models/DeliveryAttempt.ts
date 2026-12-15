import { model, Schema, Types } from 'mongoose';

export type DeliveryAttemptStatus = 'started' | 'succeeded' | 'failed';

export interface DeliveryAttempt {
  eventId: Types.ObjectId;
  endpointId: Types.ObjectId;
  attemptNumber: number;
  status: DeliveryAttemptStatus;
  responseStatus?: number;
  responseBody?: string;
  errorMessage?: string;
  retryAt?: Date;
  permanentFailure?: boolean;
  duration: number;
  attemptedAt: Date;
}

const deliveryAttemptSchema = new Schema<DeliveryAttempt>(
  {
    eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true },
    endpointId: { type: Schema.Types.ObjectId, ref: 'Endpoint', required: true },
    attemptNumber: { type: Number, required: true, min: 1, validate: Number.isInteger },
    status: { type: String, enum: ['started', 'succeeded', 'failed'], required: true },
    responseStatus: { type: Number, min: 100, max: 599 },
    responseBody: { type: String, maxlength: 4096 },
    errorMessage: { type: String, maxlength: 2000 },
    retryAt: { type: Date },
    permanentFailure: { type: Boolean, default: false },
    duration: { type: Number, required: true, min: 0, validate: Number.isInteger },
    attemptedAt: { type: Date, required: true, default: Date.now }
  },
  { timestamps: true }
);

deliveryAttemptSchema.index({ eventId: 1, attemptNumber: 1 }, { unique: true });
deliveryAttemptSchema.index({ endpointId: 1, attemptedAt: -1 });
deliveryAttemptSchema.index({ attemptedAt: -1, status: 1 });

export const DeliveryAttemptModel = model<DeliveryAttempt>(
  'DeliveryAttempt',
  deliveryAttemptSchema
);