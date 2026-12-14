import { compare, hash } from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app.js';
import { env } from '../src/config/env.js';
import { EndpointModel } from '../src/models/Endpoint.js';
import { EventModel } from '../src/models/Event.js';
import { UserModel } from '../src/models/User.js';
import { decryptEndpointSecret } from '../src/utils/secretEncryption.js';

const userId = new Types.ObjectId();
const otherUserId = new Types.ObjectId();
const endpointId = new Types.ObjectId();
const eventId = new Types.ObjectId();

function authHeader(id = userId.toString(), expiresIn?: number): string {
  const token = jwt.sign(
    { sub: id },
    env.JWT_SECRET,
    expiresIn === undefined
      ? { algorithm: 'HS256' }
      : { algorithm: 'HS256', expiresIn }
  );
  return `Bearer ${token}`;
}

function endpointDocument(
  owner = userId,
  enabled = true
): InstanceType<typeof EndpointModel> {
  const endpoint = new EndpointModel({
    _id: endpointId,
    userId: owner,
    name: 'Orders',
    url: 'https://example.com/hooks',
    enabled,
    secret: { iv: 'aXY=', authTag: 'dGFn', ciphertext: 'Y2lwaGVydGV4dA==' }
  });
  endpoint.set('createdAt', new Date('2026-01-01T00:00:00.000Z'));
  endpoint.set('updatedAt', new Date('2026-01-01T00:00:00.000Z'));
  return endpoint;
}

function eventDocument(owner = userId): InstanceType<typeof EventModel> {
  const event = new EventModel({
    _id: eventId,
    userId: owner,
    endpointId,
    eventType: 'order.created',
    payload: { orderId: 'ORD-1', amount: 1499 },
    status: 'pending',
    attemptCount: 0,
    nextAttemptAt: new Date('2026-01-01T00:00:00.000Z')
  });
  event.set('createdAt', new Date('2026-01-01T00:00:00.000Z'));
  return event;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('authentication API', () => {
  it('registers a normalized user with a bcrypt hash and a safe response', async () => {
    const createSpy = vi.spyOn(UserModel, 'create').mockResolvedValue(
      new UserModel({ name: 'Ada Lovelace', email: 'ada@example.com', passwordHash: 'stored-hash' }) as never
    );

    const response = await request(app).post('/api/auth/register').send({
      name: ' Ada Lovelace ',
      email: ' ADA@EXAMPLE.COM ',
      password: 'secure-password'
    });

    expect(response.status).toBe(201);
    expect(response.body.user).toMatchObject({ name: 'Ada Lovelace', email: 'ada@example.com' });
    expect(response.body.user).not.toHaveProperty('passwordHash');
    const created = createSpy.mock.calls[0]?.[0] as { passwordHash: string } | undefined;
    expect(created?.passwordHash).not.toBe('secure-password');
    expect(created && (await compare('secure-password', created.passwordHash))).toBe(true);
  });

  it('returns a conflict for a duplicate email registration', async () => {
    vi.spyOn(UserModel, 'create').mockRejectedValue({ code: 11000 });

    const response = await request(app).post('/api/auth/register').send({
      name: 'Ada',
      email: 'ada@example.com',
      password: 'secure-password'
    });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('email_already_registered');
  });

  it('logs in with a valid password and returns a JWT without a password hash', async () => {
    const user = new UserModel({
      _id: userId,
      name: 'Ada',
      email: 'ada@example.com',
      passwordHash: await hash('secure-password', 4)
    });
    vi.spyOn(UserModel, 'findOne').mockReturnValue({
      select: vi.fn().mockResolvedValue(user)
    } as never);

    const response = await request(app).post('/api/auth/login').send({
      email: 'ADA@example.com',
      password: 'secure-password'
    });

    expect(response.status).toBe(200);
    expect(response.body.user).toMatchObject({ id: userId.toString(), email: 'ada@example.com' });
    expect(response.body.user).not.toHaveProperty('passwordHash');
    expect(jwt.verify(response.body.accessToken, env.JWT_SECRET)).toMatchObject({ sub: userId.toString() });
  });

  it('rejects invalid passwords, missing tokens, invalid tokens, and expired tokens', async () => {
    const user = new UserModel({
      _id: userId,
      name: 'Ada',
      email: 'ada@example.com',
      passwordHash: await hash('correct-password', 4)
    });
    vi.spyOn(UserModel, 'findOne').mockReturnValue({
      select: vi.fn().mockResolvedValue(user)
    } as never);

    const invalidPassword = await request(app).post('/api/auth/login').send({
      email: 'ada@example.com',
      password: 'wrong-password'
    });
    const missing = await request(app).get('/api/auth/me');
    const invalid = await request(app).get('/api/auth/me').set('authorization', 'Bearer invalid');
    const expired = await request(app)
      .get('/api/auth/me')
      .set('authorization', authHeader(userId.toString(), -1));

    expect(invalidPassword.status).toBe(401);
    expect(missing.status).toBe(401);
    expect(invalid.status).toBe(401);
    expect(expired.status).toBe(401);
  });

  it('returns the authenticated user profile', async () => {
    const user = new UserModel({
      _id: userId,
      name: 'Ada',
      email: 'ada@example.com',
      passwordHash: 'not-selected'
    });
    vi.spyOn(UserModel, 'findById').mockResolvedValue(user);

    const response = await request(app)
      .get('/api/auth/me')
      .set('authorization', authHeader());

    expect(response.status).toBe(200);
    expect(response.body.user).toMatchObject({ id: userId.toString(), name: 'Ada' });
    expect(response.body.user).not.toHaveProperty('passwordHash');
  });
});

describe('endpoint API', () => {
  it('creates an owned endpoint with an encrypted secret returned only at creation', async () => {
    const createSpy = vi.spyOn(EndpointModel, 'create').mockResolvedValue(endpointDocument() as never);

    const created = await request(app)
      .post('/api/endpoints')
      .set('authorization', authHeader())
      .send({ name: 'Orders', url: 'https://example.com/hooks' });

    expect(created.status).toBe(201);
    expect(created.body.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const persisted = createSpy.mock.calls[0]?.[0] as { secret: Parameters<typeof decryptEndpointSecret>[0] } | undefined;
    expect(persisted?.secret).not.toBe(created.body.secret);
    expect(decryptEndpointSecret(persisted!.secret, env.ENDPOINT_ENCRYPTION_KEY)).toBe(created.body.secret);
    expect(created.body.endpoint).not.toHaveProperty('secret');

    const query = { sort: vi.fn().mockResolvedValue([endpointDocument()]) };
    const findSpy = vi.spyOn(EndpointModel, 'find').mockReturnValue(query as never);
    const listed = await request(app).get('/api/endpoints').set('authorization', authHeader());
    expect(listed.status).toBe(200);
    expect(listed.body.endpoints[0]).not.toHaveProperty('secret');
    expect(findSpy).toHaveBeenCalledWith({ userId, deletedAt: null });
  });

  it('validates endpoint URLs and requires authentication', async () => {
    const unauthorized = await request(app).post('/api/endpoints').send({
      name: 'Orders',
      url: 'https://example.com/hooks'
    });
    const invalidUrl = await request(app)
      .post('/api/endpoints')
      .set('authorization', authHeader())
      .send({ name: 'Orders', url: 'ftp://example.com/hooks' });

    expect(unauthorized.status).toBe(401);
    expect(invalidUrl.status).toBe(400);
  });

  it('scopes endpoint reads to the owner, updates only allowed fields, and soft-deletes', async () => {
    const owned = endpointDocument();
    const findOneSpy = vi.spyOn(EndpointModel, 'findOne').mockResolvedValueOnce(null);
    const foreign = await request(app)
      .get(`/api/endpoints/${endpointId}`)
      .set('authorization', authHeader(otherUserId.toString()));
    expect(foreign.status).toBe(404);
    expect(findOneSpy).toHaveBeenCalledWith({ _id: endpointId.toString(), userId: otherUserId, deletedAt: null });

    const updateSpy = vi.spyOn(EndpointModel, 'findOneAndUpdate').mockResolvedValueOnce(owned as never);
    const updated = await request(app)
      .patch(`/api/endpoints/${endpointId}`)
      .set('authorization', authHeader())
      .send({ name: 'Updated orders', enabled: false });
    expect(updated.status).toBe(200);
    expect(updateSpy).toHaveBeenCalledWith(
      { _id: endpointId.toString(), userId, deletedAt: null },
      { $set: { name: 'Updated orders', enabled: false } },
      { new: true, runValidators: true }
    );

    const massAssignment = await request(app)
      .patch(`/api/endpoints/${endpointId}`)
      .set('authorization', authHeader())
      .send({ enabled: false, secret: 'attempted mass assignment' });
    expect(massAssignment.status).toBe(400);

    updateSpy.mockResolvedValueOnce(owned as never);
    const removeResponse = await request(app)
      .delete(`/api/endpoints/${endpointId}`)
      .set('authorization', authHeader());
    expect(removeResponse.status).toBe(204);
    const deletion = vi.mocked(EndpointModel.findOneAndUpdate).mock.calls.at(-1)?.[1];
    expect(deletion).toMatchObject({ $set: { enabled: false } });
    expect((deletion as { $set: { deletedAt: Date } }).$set.deletedAt).toBeInstanceOf(Date);
  });
});

describe('event API', () => {
  const validEventBody = {
    endpointId: endpointId.toString(),
    eventType: 'order.created',
    payload: { orderId: 'ORD-1001', amount: 1499, tags: ['new', 'paid'] },
    idempotencyKey: 'order-1001-created'
  };

  it('persists new events as pending with zero attempts and an initial schedule', async () => {
    vi.spyOn(EndpointModel, 'findOne').mockResolvedValue(endpointDocument());
    const createSpy = vi.spyOn(EventModel, 'create').mockResolvedValue(eventDocument() as never);

    const response = await request(app)
      .post('/api/events')
      .set('authorization', authHeader())
      .send(validEventBody);

    expect(response.status).toBe(201);
    expect(response.body.event).toMatchObject({
      status: 'pending',
      attemptCount: 0,
      endpointId: endpointId.toString(),
      eventType: 'order.created'
    });
    expect(new Date(response.body.event.nextAttemptAt).getTime()).toBeLessThanOrEqual(Date.now());
    const persisted = createSpy.mock.calls[0]?.[0] as {
      status: string;
      attemptCount: number;
      idempotencyKey: string;
    } | undefined;
    expect(persisted?.status).toBe('pending');
    expect(persisted?.attemptCount).toBe(0);
    expect(persisted?.idempotencyKey).toBe('order-1001-created');
  });

  it('rejects invalid payloads, nonexistent or disabled endpoints, and duplicate keys', async () => {
    const invalid = await request(app)
      .post('/api/events')
      .set('authorization', authHeader())
      .send({ ...validEventBody, payload: [] });
    expect(invalid.status).toBe(400);

    const invalidEventType = await request(app)
      .post('/api/events')
      .set('authorization', authHeader())
      .send({ ...validEventBody, eventType: 'order.created\r\nX-Injected: true' });
    expect(invalidEventType.status).toBe(400);

    vi.spyOn(EndpointModel, 'findOne').mockResolvedValueOnce(null);
    const missing = await request(app)
      .post('/api/events')
      .set('authorization', authHeader())
      .send(validEventBody);
    expect(missing.status).toBe(404);

    vi.mocked(EndpointModel.findOne).mockResolvedValueOnce(endpointDocument(userId, false));
    const disabled = await request(app)
      .post('/api/events')
      .set('authorization', authHeader())
      .send(validEventBody);
    expect(disabled.status).toBe(409);

    vi.mocked(EndpointModel.findOne).mockResolvedValueOnce(endpointDocument());
    vi.spyOn(EventModel, 'create').mockRejectedValue({ code: 11000 });
    const duplicate = await request(app)
      .post('/api/events')
      .set('authorization', authHeader())
      .send(validEventBody);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('duplicate_idempotency_key');
  });

  it('paginates and filters events under the authenticated user scope', async () => {
    const chain = {
      sort: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([eventDocument()])
    };
    const findSpy = vi.spyOn(EventModel, 'find').mockReturnValue(chain as never);
    vi.spyOn(EventModel, 'countDocuments').mockResolvedValue(41);

    const response = await request(app)
      .get('/api/events?page=2&limit=20&status=pending&eventType=order.created&endpointId=' + endpointId)
      .set('authorization', authHeader());

    expect(response.status).toBe(200);
    expect(response.body.pagination).toEqual({ page: 2, limit: 20, total: 41, totalPages: 3 });
    expect(findSpy).toHaveBeenCalledWith({
      userId,
      status: 'pending',
      eventType: 'order.created',
      endpointId
    });
    expect(chain.skip).toHaveBeenCalledWith(20);
  });

  it('prevents cross-user event access and returns endpoint metadata without secrets', async () => {
    vi.spyOn(EventModel, 'findOne').mockResolvedValueOnce(null);
    const hidden = await request(app)
      .get(`/api/events/${eventId}`)
      .set('authorization', authHeader(otherUserId.toString()));
    expect(hidden.status).toBe(404);

    vi.mocked(EventModel.findOne).mockResolvedValueOnce(eventDocument());
    vi.spyOn(EndpointModel, 'findOne').mockResolvedValue(endpointDocument());
    const details = await request(app)
      .get(`/api/events/${eventId}`)
      .set('authorization', authHeader());
    expect(details.status).toBe(200);
    expect(details.body.endpoint).toMatchObject({ id: endpointId.toString(), name: 'Orders' });
    expect(details.body.endpoint).not.toHaveProperty('secret');
  });
});
