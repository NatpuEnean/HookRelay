import type { Request, RequestHandler } from 'express';
import {
  createEvent,
  getEvent,
  listEventAttempts,
  listEvents,
  replayEvent
} from '../services/eventService.js';
import { AppError } from '../utils/AppError.js';
import {
  attemptListQuerySchema,
  eventIdSchema,
  eventListQuerySchema
} from '../validators/eventSchemas.js';

function getUserId(request: Express.Request): string {
  if (!request.auth) {
    throw new AppError(401, 'unauthorized', 'Authentication is required.');
  }
  return request.auth.userId;
}

export const create: RequestHandler = async (request, response) => {
  response.status(201).json({ event: await createEvent(getUserId(request), request.body) });
};

export const list: RequestHandler = async (request, response) => {
  const filters = eventListQuerySchema.parse(request.query);
  response.json(await listEvents(getUserId(request), filters));
};

export const get: RequestHandler = async (request, response) => {
  const { id } = eventIdSchema.parse(request.params);
  response.json(await getEvent(getUserId(request), id));
};

export const replay: RequestHandler = async (request, response) => {
  const { id } = eventIdSchema.parse(request.params);
  response.status(202).json({ event: await replayEvent(getUserId(request), id) });
};

export const attempts: RequestHandler = async (request, response) => {
  const { id } = eventIdSchema.parse(request.params);
  const filters = attemptListQuerySchema.parse(request.query);
  response.json(await listEventAttempts(getUserId(request), id, filters));
};
