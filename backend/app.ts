import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import compression from 'compression';
import { env, allowedOrigins } from './src/config/env.js';
import { errorMiddleware } from './src/middlewares/error.middleware.js';
import prisma from './src/config/database.js';
import { redisStatus, withTimeout } from './src/config/redis.js';

import rootRouter from './src/routes/index.js';

const app = express();

// Render terminates TLS in front of us. Rate limiters key by user/email, not by IP alone.
app.set('trust proxy', true);
app.disable('x-powered-by');

// CORS: only our own frontend(s) may call the API from a browser.
// Requests with no Origin (Razorpay webhooks, curl, health checks) are allowed through.
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      const clean = origin.replace(/\/$/, '');
      if (allowedOrigins.includes(clean)) return callback(null, true);
      if (env.NODE_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(clean)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
  })
);

// Security Headers
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

// Compression
app.use(compression());

// Request Logging
app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));

// Razorpay webhook needs the exact raw bytes to verify its signature,
// so it must be registered BEFORE express.json().
app.use('/api/v1/payments/webhook', express.raw({ type: '*/*', limit: '1mb' }));

// Body Parsing (product images should go to Cloudinary, not JSON bodies; keep this small-ish)
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(express.static('public'));

// Routes
app.use('/api/v1', rootRouter);

// Health checks.
// /api/health/live: the process is up (Render's health check; never depends on the database,
//   so a database blip doesn't make Render restart a healthy server).
// /api/health: full check for uptime monitors; 503 when the database is unreachable.
app.get('/api/health/live', (_req, res) => {
  res.set('Cache-Control', 'no-store').json({ status: 'OK' });
});

app.get('/api/health', async (_req, res) => {
  const started = Date.now();
  let dbStatus: 'UP' | 'DOWN' = 'UP';
  try {
    await withTimeout(prisma.$queryRaw`SELECT 1`, 3_000);
  } catch {
    dbStatus = 'DOWN';
  }
  const dbMs = Date.now() - started;
  const redis = await redisStatus();

  res
    .status(dbStatus === 'UP' ? 200 : 503)
    .set('Cache-Control', 'no-store')
    .json({
      status: dbStatus === 'UP' ? (redis === 'DOWN' ? 'DEGRADED' : 'HEALTHY') : 'DOWN',
      dbStatus,
      dbMs,
      redis,
      uptime: `${Math.floor(process.uptime())}s`,
      version: env.RENDER_GIT_COMMIT?.slice(0, 7) || 'dev',
      timestamp: new Date().toISOString(),
    });
});

// Error Handling
app.use(errorMiddleware);

export { app };
