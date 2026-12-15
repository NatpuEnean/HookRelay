import express from 'express';
import { errorHandler } from './middleware/errorHandler.js';
import { corsPolicy } from './middleware/cors.js';
import { notFoundHandler } from './middleware/notFoundHandler.js';
import { rateLimit } from './middleware/rateLimit.js';
import { requestLogger } from './middleware/requestLogger.js';
import { apiRoutes } from './routes/index.js';
import { env } from './config/env.js';

export const app = express();

app.disable('x-powered-by');
app.set('trust proxy', env.TRUST_PROXY_HOPS);
app.use(corsPolicy);
app.use('/api', rateLimit({ limit: 600, windowMs: 60_000, keyPrefix: 'api' }));
app.use(requestLogger);
app.use(express.json({ limit: '1mb' }));
app.use('/api', apiRoutes);
app.use(notFoundHandler);
app.use(errorHandler);