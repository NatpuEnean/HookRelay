import { Router } from 'express';
import { authRoutes } from './authRoutes.js';
import { endpointRoutes } from './endpointRoutes.js';
import { eventRoutes } from './eventRoutes.js';
import { healthRoutes } from './healthRoutes.js';

export const apiRoutes = Router();
apiRoutes.use('/health', healthRoutes);
apiRoutes.use('/auth', authRoutes);
apiRoutes.use('/endpoints', endpointRoutes);
apiRoutes.use('/events', eventRoutes);