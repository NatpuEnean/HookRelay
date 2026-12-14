import { createServer, type IncomingMessage, type RequestOptions as HttpRequestOptions } from 'node:http';
import type { RequestOptions as HttpsRequestOptions } from 'node:https';
import { EventEmitter } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendWebhookRequest } from '../src/services/httpDelivery.js';
import {
  isPubliclyRoutable,
  resolveSafeDestination,
  type AddressResolver
} from '../src/services/ssrfGuard.js';
import { calculateRetryDelayMs, getRetryAt } from '../src/services/retryPolicy.js';
import { signDeliveryRequest, verifyDeliverySignature } from '../src/utils/deliverySignature.js';

const retryPolicy = {
  maxAttempts: 5,
  initialDelayMs: 1000,
  maxDelayMs: 10000,
  jitterRatio: 0.2
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('delivery signatures', () => {
  it('signs the exact timestamp and raw body and verifies in constant-time utility', () => {
    const rawBody = '{"id":"evt-1","payload":{"amount":14}}';
    const signature = signDeliveryRequest('endpoint-secret', '1730000000', rawBody);

    expect(signature).toMatch(/^sha256=[a-f0-9]{64}$/);
    expect(verifyDeliverySignature('endpoint-secret', '1730000000', rawBody, signature)).toBe(true);
    expect(verifyDeliverySignature('endpoint-secret', '1730000001', rawBody, signature)).toBe(false);
    expect(verifyDeliverySignature('endpoint-secret', '1730000000', `${rawBody} `, signature)).toBe(false);
    expect(verifyDeliverySignature('wrong-secret', '1730000000', rawBody, signature)).toBe(false);
    expect(verifyDeliverySignature('endpoint-secret', '1730000000', rawBody, 'sha256=invalid')).toBe(false);
  });
});

describe('retry policy', () => {
  it('applies exponential delay with jitter bounded by the configured range', () => {
    expect(calculateRetryDelayMs(1, retryPolicy, () => 0)).toBe(800);
    expect(calculateRetryDelayMs(1, retryPolicy, () => 1)).toBe(1200);
    expect(calculateRetryDelayMs(4, retryPolicy, () => 0.5)).toBe(8000);
    expect(calculateRetryDelayMs(5, retryPolicy, () => 1)).toBe(10000);
  });

  it('persists no further retry time after the maximum attempt', () => {
    const now = new Date('2026-12-14T00:00:00.000Z');
    expect(getRetryAt(4, now, retryPolicy, () => 0.5)?.getTime()).toBe(now.getTime() + 8000);
    expect(getRetryAt(5, now, retryPolicy, () => 0.5)).toBeNull();
  });
});

describe('SSRF destination checks', () => {
  it.each([
    ['127.0.0.1', 4],
    ['10.0.0.1', 4],
    ['100.100.100.200', 4],
    ['169.254.169.254', 4],
    ['172.16.0.1', 4],
    ['192.168.1.1', 4],
    ['168.63.129.16', 4],
    ['::1', 6],
    ['fc00::1', 6],
    ['fe80::1', 6],
    ['2001:20::1', 6],
    ['::ffff:127.0.0.1', 6]
  ])('blocks non-public address %s', (address, family) => {
    expect(isPubliclyRoutable(address, family)).toBe(false);
  });

  it('allows public IPv4 and global IPv6 addresses', () => {
    expect(isPubliclyRoutable('8.8.8.8', 4)).toBe(true);
    expect(isPubliclyRoutable('2606:4700:4700::1111', 6)).toBe(true);
  });

  it.each([
    'http://localhost/hook',
    'https://service.local/hook',
    'https://metadata.google.internal/hook',
    'http://127.0.0.1/hook',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.1.2.3/hook',
    'ftp://public.example/hook',
    'https://user:pass@public.example/hook',
    'not a URL'
  ])('rejects unsafe destination %s', async (url) => {
    await expect(resolveSafeDestination(url, vi.fn())).rejects.toThrow();
  });

  it('rejects a mixed public/private DNS answer and uses one pinned answer only', async () => {
    const mixedResolver: AddressResolver = vi.fn().mockResolvedValue([
      { address: '8.8.8.8', family: 4 },
      { address: '10.0.0.2', family: 4 }
    ]);
    await expect(resolveSafeDestination('https://hooks.example', mixedResolver)).rejects.toThrow(
      /publicly routable/
    );

    const resolver: AddressResolver = vi.fn().mockResolvedValue([
      { address: '8.8.4.4', family: 4 },
      { address: '1.1.1.1', family: 4 }
    ]);
    const destination = await resolveSafeDestination('https://hooks.example/path', resolver);
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(destination.address).toEqual({ address: '8.8.4.4', family: 4 });
    expect(destination.hostname).toBe('hooks.example');
  });
});

async function listen(server: ReturnType<typeof createServer>): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return (server.address() as AddressInfo).port;
}

async function close(server: ReturnType<typeof createServer>): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

function readRequestBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.once('error', reject);
    request.once('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

describe('pinned HTTP transport', () => {
  it('posts the raw body and headers to the selected address and bounds stored response bytes', async () => {
    let capturedBody = '';
    let capturedHeaders: IncomingMessage['headers'] = {};
    const server = createServer(async (request, response) => {
      capturedHeaders = request.headers;
      capturedBody = await readRequestBody(request);
      response.statusCode = 202;
      response.end('response body exceeds limit');
    });
    const port = await listen(server);

    try {
      const result = await sendWebhookRequest(
        {
          url: new URL(`http://hooks.example:${port}/deliver?mode=1`),
          hostname: 'hooks.example',
          address: { address: '127.0.0.1', family: 4 }
        },
        '{"id":"evt-1"}',
        { 'content-type': 'application/json', 'x-hookrelay-event-id': 'evt-1' },
        { connectionTimeoutMs: 1000, requestTimeoutMs: 2000, responseBodyMaxBytes: 8 }
      );

      expect(result).toEqual({ responseStatus: 202, responseBody: 'response' });
      expect(capturedBody).toBe('{"id":"evt-1"}');
      expect(capturedHeaders.host).toBe(`hooks.example:${port}`);
      expect(capturedHeaders['x-hookrelay-event-id']).toBe('evt-1');
    } finally {
      await close(server);
    }
  });

  it('aborts a slow response at the configured request timeout', async () => {
    const server = createServer((_request, response) => {
      setTimeout(() => response.end('late'), 100);
    });
    const port = await listen(server);

    try {
      await expect(
        sendWebhookRequest(
          {
            url: new URL(`http://hooks.example:${port}/slow`),
            hostname: 'hooks.example',
            address: { address: '127.0.0.1', family: 4 }
          },
          '{}',
          { 'content-type': 'application/json' },
          { connectionTimeoutMs: 500, requestTimeoutMs: 20, responseBodyMaxBytes: 10 }
        )
      ).rejects.toThrow(/timed out/);
    } finally {
      await new Promise((resolve) => setTimeout(resolve, 120));
      await close(server);
    }
  });

  it('returns redirect responses without following their Location header', async () => {
    let requestCount = 0;
    const server = createServer((_request, response) => {
      requestCount += 1;
      response.statusCode = 302;
      response.setHeader('location', 'http://127.0.0.1/private');
      response.end();
    });
    const port = await listen(server);

    try {
      const result = await sendWebhookRequest(
        {
          url: new URL(`http://hooks.example:${port}/redirect`),
          hostname: 'hooks.example',
          address: { address: '127.0.0.1', family: 4 }
        },
        '{}',
        { 'content-type': 'application/json' },
        { connectionTimeoutMs: 1000, requestTimeoutMs: 1000, responseBodyMaxBytes: 10 }
      );

      expect(result.responseStatus).toBe(302);
      expect(requestCount).toBe(1);
    } finally {
      await close(server);
    }
  });

  it('aborts a connection that does not establish before the connection timeout', async () => {
    const outgoing = new EventEmitter() as EventEmitter & {
      end: (body: string) => void;
      destroy: (error: Error) => EventEmitter;
    };
    outgoing.end = () => undefined;
    outgoing.destroy = (error) => {
      outgoing.emit('error', error);
      return outgoing;
    };
    const requestFactory = vi.fn(
      (
        _options: HttpRequestOptions & HttpsRequestOptions,
        _callback: (response: IncomingMessage) => void
      ) => outgoing as never
    );

    await expect(
      sendWebhookRequest(
        {
          url: new URL('http://hooks.example/connection'),
          hostname: 'hooks.example',
          address: { address: '8.8.8.8', family: 4 }
        },
        '{}',
        { 'content-type': 'application/json' },
        {
          connectionTimeoutMs: 20,
          requestTimeoutMs: 1000,
          responseBodyMaxBytes: 10,
          requestFactory
        }
      )
    ).rejects.toThrow('Webhook connection timed out.');

    expect(requestFactory).toHaveBeenCalledTimes(1);
    expect(requestFactory.mock.calls[0]?.[0]).toMatchObject({
      hostname: '8.8.8.8',
      headers: { host: 'hooks.example' }
    });
  });
});
