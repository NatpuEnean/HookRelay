import type { Request, RequestHandler } from 'express';
import {
  createEndpoint,
  deleteEndpoint,
  getEndpoint,
  listEndpoints,
  setEndpointPaused,
  updateEndpoint
} from '../services/endpointService.js';
import { testEndpoint } from '../services/endpointTestService.js';
import { AppError } from '../utils/AppError.js';
import { resourceIdSchema } from '../validators/endpointSchemas.js';

function getUserId(request: Express.Request): string {
  if (!request.auth) {
    throw new AppError(401, 'unauthorized', 'Authentication is required.');
  }
  return request.auth.userId;
}

function getEndpointId(request: Request): string {
  return resourceIdSchema.parse(request.params).id;
}

export const create: RequestHandler = async (request, response) => {
  response.status(201).json(await createEndpoint(getUserId(request), request.body));
};

export const list: RequestHandler = async (request, response) => {
  response.json({ endpoints: await listEndpoints(getUserId(request)) });
};

export const get: RequestHandler = async (request, response) => {
  response.json({ endpoint: await getEndpoint(getUserId(request), getEndpointId(request)) });
};

export const update: RequestHandler = async (request, response) => {
  response.json({
    endpoint: await updateEndpoint(getUserId(request), getEndpointId(request), request.body)
  });
};

export const remove: RequestHandler = async (request, response) => {
  await deleteEndpoint(getUserId(request), getEndpointId(request));
  response.status(204).end();
};

export const pause: RequestHandler = async (request, response) => {
  response.json({
    endpoint: await setEndpointPaused(getUserId(request), getEndpointId(request), true)
  });
};

export const resume: RequestHandler = async (request, response) => {
  response.json({
    endpoint: await setEndpointPaused(getUserId(request), getEndpointId(request), false)
  });
};

export const test: RequestHandler = async (request, response) => {
  response.json({ result: await testEndpoint(getUserId(request), getEndpointId(request)) });
};
