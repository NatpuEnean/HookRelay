import type { RequestHandler } from 'express';
import { getHealthReport } from '../services/healthService.js';

export const getHealth: RequestHandler = (_request, response) => {
  const report = getHealthReport();
  response.status(report.httpStatus).json({
    status: report.status,
    database: report.database
  });
};