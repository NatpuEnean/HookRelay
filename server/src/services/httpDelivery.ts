import {
  request as httpRequest,
  type ClientRequest,
  type IncomingMessage,
  type RequestOptions as HttpRequestOptions
} from 'node:http';
import { request as httpsRequest, type RequestOptions as HttpsRequestOptions } from 'node:https';
import { isIP } from 'node:net';
import type { SafeDestination } from './ssrfGuard.js';

export interface HttpDeliveryResult {
  responseStatus: number;
  responseBody: string;
}

export interface HttpDeliveryOptions {
  connectionTimeoutMs: number;
  requestTimeoutMs: number;
  responseBodyMaxBytes: number;
  requestFactory?: (
    options: HttpRequestOptions & HttpsRequestOptions,
    callback: (response: IncomingMessage) => void
  ) => ClientRequest;
}

export function sendWebhookRequest(
  destination: SafeDestination,
  rawBody: string,
  headers: Record<string, string>,
  options: HttpDeliveryOptions
): Promise<HttpDeliveryResult> {
  return new Promise((resolve, reject) => {
    const port = destination.url.port ? Number(destination.url.port) : undefined;
    const requestOptions: HttpRequestOptions & HttpsRequestOptions = {
      protocol: destination.url.protocol,
      hostname: destination.address.address,
      family: destination.address.family,
      ...(port === undefined ? {} : { port }),
      method: 'POST',
      path: `${destination.url.pathname}${destination.url.search}`,
      headers: { ...headers, host: destination.url.host },
      agent: false,
      ...(destination.url.protocol === 'https:' && isIP(destination.hostname) === 0
        ? { servername: destination.hostname }
        : {})
    };

    const transport =
      options.requestFactory ??
      (destination.url.protocol === 'https:' ? httpsRequest : httpRequest);
    const outgoing = transport(requestOptions, (incoming) => {
      const bodyChunks: Buffer[] = [];
      let storedBytes = 0;

      incoming.on('data', (chunk: Buffer | string) => {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        const remaining = options.responseBodyMaxBytes - storedBytes;
        if (remaining > 0) {
          const stored = bytes.subarray(0, remaining);
          bodyChunks.push(stored);
          storedBytes += stored.length;
        }
      });

      incoming.once('error', (error: Error) => reject(error));
      incoming.once('aborted', () => reject(new Error('Webhook response was interrupted.')));
      incoming.once('end', () => {
        resolve({
          responseStatus: incoming.statusCode ?? 0,
          responseBody: Buffer.concat(bodyChunks).toString('utf8')
        });
      });
    });

    const connectionTimer = setTimeout(() => {
      outgoing.destroy(new Error('Webhook connection timed out.'));
    }, options.connectionTimeoutMs);
    const requestTimer = setTimeout(() => {
      outgoing.destroy(new Error('Webhook request timed out.'));
    }, options.requestTimeoutMs);

    const clearConnectionTimer = (): void => {
      clearTimeout(connectionTimer);
    };

    outgoing.once('socket', (socket) => {
      socket.once('connect', () => {
        if (destination.url.protocol === 'http:') clearConnectionTimer();
      });
      if (destination.url.protocol === 'https:') {
        socket.once('secureConnect', clearConnectionTimer);
      }
    });

    const cleanup = (): void => {
      clearTimeout(connectionTimer);
      clearTimeout(requestTimer);
    };

    outgoing.once('error', (error: Error) => {
      cleanup();
      reject(error);
    });
    outgoing.once('close', cleanup);
    outgoing.end(rawBody);
  });
}
