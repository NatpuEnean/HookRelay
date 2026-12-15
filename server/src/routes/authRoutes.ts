import { Router } from 'express';
import { currentUser, login, register } from '../controllers/authController.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { validateBody } from '../validators/validateRequest.js';
import { loginSchema, registerSchema } from '../validators/authSchemas.js';

export const authRoutes = Router();
authRoutes.post('/register', rateLimit({ limit: 5, windowMs: 60 * 60_000, keyPrefix: 'register' }), validateBody(registerSchema), register);
authRoutes.post('/login', rateLimit({ limit: 10, windowMs: 60_000, keyPrefix: 'login' }), validateBody(loginSchema), login);
authRoutes.get('/me', requireAuth, currentUser);
