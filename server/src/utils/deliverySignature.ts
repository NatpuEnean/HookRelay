import { createHmac, timingSafeEqual } from 'node:crypto';

export function signDeliveryRequest(secret: string, timestamp: string, rawBody: string): string {
  const digest = createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex');
  return `sha256=${digest}`;
}

export function verifyDeliverySignature(
  secret: string,
  timestamp: string,
  rawBody: string,
  signature: string
): boolean {
  const match = /^sha256=([a-f\d]{64})$/i.exec(signature);
  if (!match?.[1]) return false;

  const expected = Buffer.from(signDeliveryRequest(secret, timestamp, rawBody).slice(7), 'hex');
  const received = Buffer.from(match[1], 'hex');
  return received.length === expected.length && timingSafeEqual(received, expected);
}
