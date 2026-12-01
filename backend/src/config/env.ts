import { z } from 'zod';
import dotenv from 'dotenv';

dotenv.config();

const envSchema = z.object({
  PORT: z.string().default('3007'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DATABASE_URL: z.string().url('Invalid database URL'),
  JWT_SECRET: z.string().min(32, 'JWT secret must be at least 32 characters'),
  CORS_ORIGIN: z.string().min(1, 'CORS origin is required'),
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  // Second factor for the owner/admin login. Owner login is disabled until this is set.
  OWNER_SECRET_KEY: z.string().optional(),
  FRONTEND_URL: z.string().optional(),
  PYTHON_AI_SERVICE_URL: z.string().optional(),
  AI_SERVICE_API_KEY: z.string().optional(),
});

const _env = envSchema.safeParse(process.env);

if (!_env.success) {
  console.error('❌ Invalid environment variables:', _env.error.format());
  process.exit(1);
}

export const env = _env.data;

/** Browser origins allowed to call the API (comma-separated CORS_ORIGIN + FRONTEND_URL). */
export const allowedOrigins: string[] = [
  'https://alpha-power-zone-apz.vercel.app', // current production frontend
  ...env.CORS_ORIGIN.split(','),
  ...(env.FRONTEND_URL ? env.FRONTEND_URL.split(',') : []),
]
  .map((o) => o.trim().replace(/\/$/, ''))
  .filter(Boolean);
