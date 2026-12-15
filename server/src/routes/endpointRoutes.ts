import { Router } from 'express';
import * as endpointController from '../controllers/endpointController.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { validateBody } from '../validators/validateRequest.js';
import { createEndpointSchema, updateEndpointSchema } from '../validators/endpointSchemas.js';

export const endpointRoutes = Router();
endpointRoutes.use(requireAuth);
endpointRoutes.post('/', validateBody(createEndpointSchema), endpointController.create);
endpointRoutes.get('/', endpointController.list);
endpointRoutes.post('/:id/test', rateLimit({ limit: 20, windowMs: 15 * 60_000, keyPrefix: 'endpoint-test' }), endpointController.test);
endpointRoutes.post('/:id/pause', endpointController.pause);
endpointRoutes.post('/:id/resume', endpointController.resume);
endpointRoutes.get('/:id', endpointController.get);
endpointRoutes.patch('/:id', validateBody(updateEndpointSchema), endpointController.update);
endpointRoutes.delete('/:id', endpointController.remove);
