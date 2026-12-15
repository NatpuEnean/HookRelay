import type { RequestHandler } from 'express';
import { env } from '../config/env.js';

const allowedOrigins = new Set(env.CORS_ORIGINS);

export const corsPolicy: RequestHandler = (request, response, next) => {
  const origin = request.get('origin');
  if (!origin || !allowedOrigins.has(origin)) {
    next();
    return;
  }

  response.setHeader('Access-Control-Allow-Origin', origin);
  response.setHeader('Vary', 'Origin');
  response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  response.setHeader('Access-Control-Max-Age', '600');
  if (request.method === 'OPTIONS') {
    response.status(204).end();
    return;
  }
  next();
};
