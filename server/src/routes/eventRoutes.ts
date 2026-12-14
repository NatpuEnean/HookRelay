import { Router } from 'express';
import * as eventController from '../controllers/eventController.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { validateBody } from '../validators/validateRequest.js';
import { createEventSchema } from '../validators/eventSchemas.js';

export const eventRoutes = Router();
eventRoutes.use(requireAuth);
eventRoutes.post('/', validateBody(createEventSchema), eventController.create);
eventRoutes.get('/', eventController.list);
eventRoutes.get('/:id', eventController.get);
