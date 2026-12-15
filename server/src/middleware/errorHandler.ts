import type { ErrorRequestHandler } from 'express';
import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { AppError, type ApiErrorDetail } from '../utils/AppError.js';

function getZodDetails(error: ZodError): ApiErrorDetail[] {
  return error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message
  }));
}

function getMongooseDetails(error: mongoose.Error.ValidationError): ApiErrorDetail[] {
  return Object.values(error.errors).map((fieldError) => ({
    path: fieldError.path,
    message: fieldError.message
  }));
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 11000
  );
}

function isMalformedJsonError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    error.type === 'entity.parse.failed'
  );
}

export const errorHandler: ErrorRequestHandler = (error: unknown, request, response, _next) => {
  let apiError: AppError;

  if (error instanceof AppError) {
    apiError = error;
  } else if (error instanceof ZodError) {
    apiError = new AppError(400, 'validation_error', 'Request validation failed.', getZodDetails(error));
  } else if (error instanceof mongoose.Error.ValidationError) {
    apiError = new AppError(400, 'validation_error', 'Document validation failed.', getMongooseDetails(error));
  } else if (error instanceof mongoose.Error.CastError) {
    apiError = new AppError(400, 'invalid_value', 'A supplied value is invalid.');
  } else if (isDuplicateKeyError(error)) {
    apiError = new AppError(409, 'duplicate_resource', 'A resource with those values already exists.');
  } else if (isMalformedJsonError(error)) {
    apiError = new AppError(400, 'invalid_json', 'Request body contains malformed JSON.');
  } else {
    apiError = new AppError(500, 'internal_error', 'An unexpected error occurred.');
  }

  if (apiError.statusCode >= 500) {
    const errorName = error instanceof Error ? error.name : 'UnknownError';
    const route = request.route?.path;
    const routeLabel = typeof route === 'string' ? `${request.baseUrl}${route}` : 'unmatched route';
    console.error(`API request failed (${errorName}) for ${request.method} ${routeLabel}.`);
  }

  response.status(apiError.statusCode).json({
    success: false,
    error: {
      code: apiError.code,
      message: apiError.message,
      ...(apiError.details ? { details: apiError.details } : {})
    }
  });
};