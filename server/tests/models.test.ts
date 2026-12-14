import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { EndpointModel } from '../src/models/Endpoint.js';
import { EventModel } from '../src/models/Event.js';
import { UserModel } from '../src/models/User.js';

describe('Mongoose models', () => {
  it('normalizes user email and requires a password hash', async () => {
    const user = new UserModel({ name: 'Ada', email: ' ADA@example.com ' });

    expect(user.email).toBe('ada@example.com');
    await expect(user.validate()).rejects.toThrow(/passwordHash/);
  });

  it('defines per-user partial idempotency uniqueness', () => {
    const idempotencyIndex = EventModel.schema.indexes().find(
      ([keys]) => 'userId' in keys && 'idempotencyKey' in keys
    );

    expect(idempotencyIndex?.[1]).toMatchObject({
      unique: true,
      partialFilterExpression: { idempotencyKey: { $type: 'string' } }
    });
  });

  it('keeps endpoint secret envelopes out of default JSON serialization', () => {
    const endpoint = new EndpointModel({
      userId: new Types.ObjectId(),
      name: 'Primary',
      url: 'https://example.com/hooks',
      secret: {
        iv: 'aXY=',
        authTag: 'dGFn',
        ciphertext: 'Y2lwaGVydGV4dA=='
      }
    });

    expect(endpoint.toJSON()).not.toHaveProperty('secret');
  });

  it('rejects event payloads that are not objects', async () => {
    const event = new EventModel({
      userId: new Types.ObjectId(),
      endpointId: new Types.ObjectId(),
      eventType: 'record.created',
      payload: 'not-an-object'
    });

    await expect(event.validate()).rejects.toThrow(/payload/);
  });
});