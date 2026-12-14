import type { RequestHandler } from 'express';
import jwt, { type JwtPayload } from 'jsonwebtoken';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

export const requireAuth: RequestHandler = (request, _response, next) => {
  const authorization = request.get('authorization');
  const match = authorization?.match(/^Bearer\s+([^\s]+)$/i);

  if (!match) {
    next(new AppError(401, 'unauthorized', 'A valid bearer token is required.'));
    return;
  }

  const token = match[1];
  if (!token) {
    next(new AppError(401, 'unauthorized', 'A valid bearer token is required.'));
    return;
  }

  try {
    const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
    const userId = (payload as JwtPayload).sub;
    if (typeof userId !== 'string' || !Types.ObjectId.isValid(userId)) {
      throw new AppError(401, 'unauthorized', 'The access token is invalid or expired.');
    }
    request.auth = { userId };
    next();
  } catch {
    next(new AppError(401, 'unauthorized', 'The access token is invalid or expired.'));
  }
};
