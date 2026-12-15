import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  CORS_ORIGINS: z.string().default('').transform((value) =>
    value.split(',').map((origin) => origin.trim()).filter(Boolean)
  ),
  MONGODB_URI: z
    .string()
    .regex(/^mongodb(?:\+srv)?:\/\//, 'Must be a MongoDB connection string'),
  JWT_SECRET: z
    .string()
    .min(32, 'Must be at least 32 characters long')
    .refine((value) => !value.startsWith('replace-with-'), 'Must not use an example placeholder.'),
  JWT_ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(50).max(2147483647).default(1000),
  WORKER_LEASE_MS: z.coerce.number().int().min(1000).max(2147483647).default(60000),
  DELIVERY_DNS_TIMEOUT_MS: z.coerce.number().int().min(50).max(2147483647).default(5000),
  DELIVERY_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(50).max(2147483647).default(5000),
  DELIVERY_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(100).max(2147483647).default(15000),
  DELIVERY_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(5),
  DELIVERY_INITIAL_DELAY_MS: z.coerce.number().int().min(1).max(2147483647).default(1000),
  DELIVERY_MAX_DELAY_MS: z.coerce.number().int().min(1).max(2147483647).default(60000),
  DELIVERY_RETRY_JITTER_RATIO: z.coerce.number().min(0).max(1).default(0.2),
  DELIVERY_RESPONSE_BODY_MAX_BYTES: z.coerce.number().int().min(0).max(4096).default(4096),
  ENDPOINT_ENCRYPTION_KEY: z.string().refine((value) => {
    const key = Buffer.from(value, 'base64');
    return key.length === 32 && key.toString('base64') === value;
  }, 'Must be a base64-encoded 32-byte key')
}).superRefine((values, context) => {
  if (values.WORKER_LEASE_MS <= values.DELIVERY_DNS_TIMEOUT_MS + values.DELIVERY_REQUEST_TIMEOUT_MS) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['WORKER_LEASE_MS'],
      message: 'Must exceed the DNS and request timeout budgets combined.'
    });
  }
  if (values.DELIVERY_CONNECTION_TIMEOUT_MS > values.DELIVERY_REQUEST_TIMEOUT_MS) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['DELIVERY_CONNECTION_TIMEOUT_MS'],
      message: 'Must not exceed DELIVERY_REQUEST_TIMEOUT_MS.'
    });
  }
  if (values.DELIVERY_MAX_DELAY_MS < values.DELIVERY_INITIAL_DELAY_MS) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['DELIVERY_MAX_DELAY_MS'],
      message: 'Must be greater than or equal to DELIVERY_INITIAL_DELAY_MS.'
    });
  }
});

const parsedEnvironment = environmentSchema.safeParse(process.env);

if (!parsedEnvironment.success) {
  const issues = parsedEnvironment.error.issues
    .map((issue) => `${issue.path.join('.') || 'environment'}: ${issue.message}`)
    .join('; ');
  throw new Error(`Invalid environment configuration: ${issues}`);
}

export const env = {
  ...parsedEnvironment.data,
  ENDPOINT_ENCRYPTION_KEY: Buffer.from(
    parsedEnvironment.data.ENDPOINT_ENCRYPTION_KEY,
    'base64'
  )
};