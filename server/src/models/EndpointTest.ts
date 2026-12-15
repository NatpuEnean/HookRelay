import { model, Schema, Types } from 'mongoose';

export interface EndpointTest {
  userId: Types.ObjectId;
  endpointId: Types.ObjectId;
  status: 'succeeded' | 'failed';
  responseStatus?: number;
  errorMessage?: string;
  duration: number;
  attemptedAt: Date;
}

const endpointTestSchema = new Schema<EndpointTest>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    endpointId: { type: Schema.Types.ObjectId, ref: 'Endpoint', required: true },
    status: { type: String, enum: ['succeeded', 'failed'], required: true },
    responseStatus: { type: Number, min: 100, max: 599 },
    errorMessage: { type: String, maxlength: 500 },
    duration: { type: Number, min: 0, required: true },
    attemptedAt: { type: Date, required: true }
  },
  { timestamps: true }
);

endpointTestSchema.index({ userId: 1, attemptedAt: -1 });
endpointTestSchema.index({ endpointId: 1, attemptedAt: -1 });

export const EndpointTestModel = model<EndpointTest>('EndpointTest', endpointTestSchema);
