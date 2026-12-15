import { z } from 'zod';
import { resourceIdSchema } from './endpointSchemas.js';

const jsonValueSchema: z.ZodType<unknown> = z.lazy(() =>
  z.union([
    z.string(),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema)
  ])
);

export const createEventSchema = z
  .object({
    endpointId: z.string().regex(/^[a-f\d]{24}$/i),
    eventType: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .refine((value) => /^[\x20-\x7e]+$/.test(value), 'Event type must contain printable ASCII only.'),
    payload: z.record(z.string(), jsonValueSchema),
    idempotencyKey: z.string().trim().min(1).max(255).optional()
  })
  .strict();

export const eventListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    status: z.enum(['pending', 'processing', 'retrying', 'paused', 'delivered', 'failed']).optional(),
    eventType: z.string().trim().min(1).max(200).optional(),
    endpointId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
    search: z.string().trim().min(1).max(200).optional(),
    sort: z.enum(['asc', 'desc']).default('desc')
  })
  .strict();

export const eventIdSchema = resourceIdSchema;

export const attemptListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['started', 'succeeded', 'failed']).optional()
}).strict();
