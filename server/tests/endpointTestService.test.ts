import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Types } from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/services/ssrfGuard.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/ssrfGuard.js')>();
  return { ...actual, resolveSafeDestination: vi.fn() };
});

import { env } from '../src/config/env.js';
import { EndpointModel } from '../src/models/Endpoint.js';
import { EndpointTestModel } from '../src/models/EndpointTest.js';
import { testEndpoint } from '../src/services/endpointTestService.js';
import { resolveSafeDestination } from '../src/services/ssrfGuard.js';
import { encryptEndpointSecret } from '../src/utils/secretEncryption.js';
import { verifyDeliverySignature } from '../src/utils/deliverySignature.js';

const userId = new Types.ObjectId();
const endpointId = new Types.ObjectId();
const secret = 'controlled-test-endpoint-secret';

async function listen(server: ReturnType<typeof createServer>): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return (server.address() as AddressInfo).port;
}

async function close(server: ReturnType<typeof createServer>): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.once('error', reject);
    request.once('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('endpoint test delivery', () => {
  it.each([
    [202, 'succeeded'],
    [503, 'failed']
  ] as const)('reports and records the actual HTTP %s result', async (httpStatus, status) => {
    let rawBody = '';
    let receivedHeaders: IncomingMessage['headers'] = {};
    const server = createServer(async (request, response) => {
      rawBody = await readBody(request);
      receivedHeaders = request.headers;
      response.statusCode = httpStatus;
      response.end();
    });
    const port = await listen(server);
    const endpoint = new EndpointModel({
      _id: endpointId,
      userId,
      name: 'Test destination',
      url: `http://hooks.example:${port}/receive`,
      enabled: true,
      deletedAt: null,
      secret: encryptEndpointSecret(secret, env.ENDPOINT_ENCRYPTION_KEY)
    });
    vi.spyOn(EndpointModel, 'findOne').mockReturnValue({
      select: vi.fn().mockResolvedValue(endpoint)
    } as never);
    vi.mocked(resolveSafeDestination).mockResolvedValue({
      url: new URL(endpoint.url),
      hostname: 'hooks.example',
      address: { address: '127.0.0.1', family: 4 }
    });
    const testCreate = vi.spyOn(EndpointTestModel, 'create').mockImplementation((async (
      input: Record<string, unknown>
    ) => new EndpointTestModel({ _id: new Types.ObjectId(), ...input })) as never);

    try {
      const result = await testEndpoint(userId.toString(), endpointId.toString());

      expect(result.status).toBe(status);
      expect(result.responseStatus).toBe(httpStatus);
      expect(resolveSafeDestination).toHaveBeenCalledWith(endpoint.url);
      expect(receivedHeaders['x-hookrelay-event-type']).toBe('hookrelay.endpoint.test');
      expect(receivedHeaders['x-hookrelay-signature']).toEqual(expect.stringMatching(/^sha256=/));
      expect(JSON.parse(rawBody)).toMatchObject({
        eventType: 'hookrelay.endpoint.test',
        payload: { test: true }
      });
      expect(verifyDeliverySignature(
        secret,
        String(receivedHeaders['x-hookrelay-timestamp']),
        rawBody,
        String(receivedHeaders['x-hookrelay-signature'])
      )).toBe(true);
      expect(testCreate.mock.calls[0]?.[0]).toMatchObject({
        userId,
        endpointId,
        status,
        responseStatus: httpStatus
      });
    } finally {
      await close(server);
    }
  });

  it('rejects disabled endpoints before making a destination request', async () => {
    const endpoint = new EndpointModel({
      _id: endpointId,
      userId,
      name: 'Disabled',
      url: 'https://hooks.example/receive',
      enabled: false,
      deletedAt: null,
      secret: encryptEndpointSecret(secret, env.ENDPOINT_ENCRYPTION_KEY)
    });
    vi.spyOn(EndpointModel, 'findOne').mockReturnValue({
      select: vi.fn().mockResolvedValue(endpoint)
    } as never);
    const resolve = vi.mocked(resolveSafeDestination);
    const createTest = vi.spyOn(EndpointTestModel, 'create');

    await expect(testEndpoint(userId.toString(), endpointId.toString()))
      .rejects.toMatchObject({ code: 'endpoint_disabled' });

    expect(resolve).not.toHaveBeenCalled();
    expect(createTest).not.toHaveBeenCalled();
  });
});
