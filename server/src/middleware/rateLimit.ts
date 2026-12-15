import type { RequestHandler } from 'express';
import { AppError } from '../utils/AppError.js';

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, RateLimitEntry>();

export function rateLimit(options: {
  limit: number;
  windowMs: number;
  keyPrefix: string;
}): RequestHandler {
  return (request, response, next) => {
    const now = Date.now();
    const key = `${options.keyPrefix}:${request.ip ?? request.socket.remoteAddress ?? 'unknown'}`;
    let entry = buckets.get(key);

    if (!entry || entry.resetAt <= now) {
      if (buckets.size >= 10000) {
        for (const [bucketKey, bucket] of buckets) {
          if (bucket.resetAt <= now) buckets.delete(bucketKey);
        }
      }
      if (buckets.size >= 10000) {
        response.setHeader('Retry-After', '60');
        next(new AppError(429, 'rate_limit_exceeded', 'Too many requests. Please retry later.'));
        return;
      }
      entry = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, entry);
    }

    entry.count += 1;
    response.setHeader('X-RateLimit-Limit', String(options.limit));
    response.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.limit - entry.count)));
    response.setHeader('X-RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));
    if (entry.count > options.limit) {
      response.setHeader('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))));
      next(new AppError(429, 'rate_limit_exceeded', 'Too many requests. Please retry later.'));
      return;
    }
    next();
  };
}
