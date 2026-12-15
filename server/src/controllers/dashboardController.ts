import type { RequestHandler } from 'express';
import { getDashboardMetrics } from '../services/dashboardService.js';
import { AppError } from '../utils/AppError.js';

export const getMetrics: RequestHandler = async (request, response) => {
  if (!request.auth) {
    throw new AppError(401, 'unauthorized', 'Authentication is required.');
  }
  response.json(await getDashboardMetrics(request.auth.userId));
};
