import { z } from 'zod';

const endpointUrlSchema = z.string().trim().max(2048).url().refine((value) => {
  try {
    const parsed = new URL(value);
    return (
      ['http:', 'https:'].includes(parsed.protocol) &&
      parsed.username.length === 0 &&
      parsed.password.length === 0
    );
  } catch {
    return false;
  }
}, 'URL must use HTTP or HTTPS and must not contain credentials.');

const nameSchema = z.string().trim().min(1).max(120);

export const createEndpointSchema = z
  .object({ name: nameSchema, url: endpointUrlSchema })
  .strict();

export const updateEndpointSchema = z
  .object({
    name: nameSchema.optional(),
    url: endpointUrlSchema.optional(),
    enabled: z.boolean().optional(),
    paused: z.boolean().optional()
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'At least one field must be provided.');

export const resourceIdSchema = z.object({
  id: z.string().regex(/^[a-f\d]{24}$/i, 'A valid resource ID is required.')
});
