import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { validateBody } from '../src/validators/validateRequest.js';
import { z } from 'zod';

const validationApp = express();
validationApp.use(express.json());
validationApp.post(
  '/validated',
  validateBody(z.object({ name: z.string().min(1) })),
  (request, response) => response.status(201).json(request.body)
);
validationApp.use(errorHandler);

describe('validateBody', () => {
  it('passes validated request data to the route handler', async () => {
    const response = await request(validationApp)
      .post('/validated')
      .send({ name: 'HookRelay' });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({ name: 'HookRelay' });
  });

  it('returns structured validation details for invalid request data', async () => {
    const response = await request(validationApp)
      .post('/validated')
      .send({ name: '' });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      success: false,
      error: {
        code: 'validation_error',
        details: [{ path: 'name' }]
      }
    });
  });
});