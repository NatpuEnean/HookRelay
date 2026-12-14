import type { RequestHandler } from 'express';
import { AppError } from '../utils/AppError.js';

export const notFoundHandler: RequestHandler = (_request, _response, next) => {
  next(new AppError(404, 'not_found', 'The requested route was not found.'));
};