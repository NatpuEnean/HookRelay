import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { corsPolicy } from '../src/middleware/cors.js';
import { rateLimit } from '../src/middleware/rateLimit.js';

describe('rate limiting', () => {
  it('rejects requests over the configured window and reports retry information', async () => {
    const app = express();
    app.get(
      '/limited',
      rateLimit({ limit: 1, windowMs: 60_000, keyPrefix: `middleware-test-${Date.now()}` }),
      (_request, response) => response.json({ ok: true })
    );
    app.use(errorHandler);

    const first = await request(app).get('/limited');
    const second = await request(app).get('/limited');

    expect(first.status).toBe(200);
    expect(first.headers['x-ratelimit-limit']).toBe('1');
    expect(second.status).toBe(429);
    expect(second.headers['retry-after']).toBeDefined();
    expect(second.body.error.code).toBe('rate_limit_exceeded');
  });

  it('only emits CORS headers for explicitly allowed origins', async () => {
    const app = express();
    app.use(corsPolicy);
    app.get('/resource', (_request, response) => response.json({ ok: true }));

    const allowed = await request(app)
      .get('/resource')
      .set('origin', 'https://allowed.example');
    const blocked = await request(app)
      .get('/resource')
      .set('origin', 'https://other.example');
    const preflight = await request(app)
      .options('/resource')
      .set('origin', 'https://allowed.example');

    expect(allowed.headers['access-control-allow-origin']).toBe('https://allowed.example');
    expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
    expect(preflight.status).toBe(204);
    expect(preflight.headers['access-control-allow-methods']).toContain('POST');
  });
});
