import { Router } from 'express';
import { getMetrics } from '../controllers/dashboardController.js';
import { requireAuth } from '../middleware/requireAuth.js';

export const dashboardRoutes = Router();
dashboardRoutes.use(requireAuth);
dashboardRoutes.get('/', getMetrics);
