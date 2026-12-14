import type { RequestHandler } from 'express';
import { getCurrentUser, loginUser, registerUser } from '../services/authService.js';
import { AppError } from '../utils/AppError.js';

function getUserId(request: Express.Request): string {
  if (!request.auth) {
    throw new AppError(401, 'unauthorized', 'Authentication is required.');
  }
  return request.auth.userId;
}

export const register: RequestHandler = async (request, response) => {
  const user = await registerUser(request.body);
  response.status(201).json({ user });
};

export const login: RequestHandler = async (request, response) => {
  response.json(await loginUser(request.body));
};

export const currentUser: RequestHandler = async (request, response) => {
  response.json({ user: await getCurrentUser(getUserId(request)) });
};
