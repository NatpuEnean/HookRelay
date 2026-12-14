import { Router } from 'express';
import * as endpointController from '../controllers/endpointController.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { validateBody } from '../validators/validateRequest.js';
import { createEndpointSchema, updateEndpointSchema } from '../validators/endpointSchemas.js';

export const endpointRoutes = Router();
endpointRoutes.use(requireAuth);
endpointRoutes.post('/', validateBody(createEndpointSchema), endpointController.create);
endpointRoutes.get('/', endpointController.list);
endpointRoutes.get('/:id', endpointController.get);
endpointRoutes.patch('/:id', validateBody(updateEndpointSchema), endpointController.update);
endpointRoutes.delete('/:id', endpointController.remove);
