import { model, Schema, Types } from 'mongoose';
import type { EncryptedSecret } from '../utils/secretEncryption.js';

export interface Endpoint {
  userId: Types.ObjectId;
  name: string;
  url: string;
  secret: EncryptedSecret;
  enabled: boolean;
  paused: boolean;
  deletedAt: Date | null;
}

const encryptedSecretSchema = new Schema<EncryptedSecret>(
  {
    iv: { type: String, required: true },
    authTag: { type: String, required: true },
    ciphertext: { type: String, required: true }
  },
  { _id: false }
);

const endpointSchema = new Schema<Endpoint>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 120 },
    url: {
      type: String,
      required: true,
      trim: true,
      validate: {
        validator: (value: string) => {
          try {
            return ['http:', 'https:'].includes(new URL(value).protocol);
          } catch {
            return false;
          }
        },
        message: 'Endpoint URL must be a valid HTTP or HTTPS URL.'
      }
    },
    secret: { type: encryptedSecretSchema, required: true, select: false },
    enabled: { type: Boolean, default: true, required: true },
    paused: { type: Boolean, default: false, required: true },
    deletedAt: { type: Date, default: null }
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_document, returnedObject: Record<string, unknown>) => {
        delete returnedObject.secret;
        return returnedObject;
      }
    }
  }
);

export const EndpointModel = model<Endpoint>('Endpoint', endpointSchema);