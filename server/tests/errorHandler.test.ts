import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../src/middleware/errorHandler.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('error handler logging', () => {
  it('logs only safe route metadata for internal errors', async () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const app = express();
    app.get('/private/:id', (_request, _response, next) => {
      next(new Error('sensitive database failure details'));
    });
    app.use(errorHandler);

    const response = await request(app).get('/private/secret-id');

    expect(response.status).toBe(500);
    expect(response.body.error.message).toBe('An unexpected error occurred.');
    expect(logger).toHaveBeenCalledWith(
      'API request failed (Error) for GET /private/:id.'
    );
    expect(logger.mock.calls.flat().join(' ')).not.toContain('sensitive database failure details');
    expect(logger.mock.calls.flat().join(' ')).not.toContain('secret-id');
  });
});
