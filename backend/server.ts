import type { Server } from 'http';
import { app } from './app.js';
import { env } from './src/config/env.js';
import prisma from './src/config/database.js';
import { initMonitoring, flushMonitoring, reportError } from './src/config/monitoring.js';
import { getRedis, closeRedis } from './src/config/redis.js';
import { startCartReminderJob, stopCartReminderJob } from './src/services/cartReminder.service.js';
import { startReorderJob, stopReorderJob } from './src/services/reorder.service.js';
import { startRewardsJob, stopRewardsJob } from './src/services/rewards.service.js';
import { startExpiryJob, stopExpiryJob } from './src/services/expiry.service.js';
import { startStockAlertJob, stopStockAlertJob } from './src/services/stockAlert.service.js';
import { ensureSearchText } from './src/services/searchIndex.service.js';

await initMonitoring();
getRedis(); // connect early (optional; the app works without it)

const PORT = env.PORT || 5000;
let server: Server | null = null;

/**
 * Start the server
 */
const startServer = async () => {
  const maxRetries = 5;
  let attempt = 0;

  while (attempt < maxRetries) {
    try {
      attempt++;
      console.log(`🔌 Connecting to database (Attempt ${attempt}/${maxRetries})...`);
      // Test database connection
      await prisma.$connect();
      console.log('✅ Database connected successfully');

      server = app.listen(PORT, () => {
        console.log(`🚀 Server running in ${env.NODE_ENV} mode on port ${PORT}`);
        startCartReminderJob();
        startReorderJob();
        startRewardsJob();
        startExpiryJob();
        startStockAlertJob();
        // Fill in search text for products that don't have it yet (first deploy, seed scripts).
        void ensureSearchText();
      });
      // Render's proxy keeps connections open for up to 60 s; stay open a little longer than that
      // so it never sends a request on a socket we just closed (random 502s).
      server.keepAliveTimeout = 65_000;
      server.headersTimeout = 66_000;
      return; // Connection successful, exit function
    } catch (error) {
      console.error(`❌ Connection attempt ${attempt} failed:`, error instanceof Error ? error.message : error);
      if (attempt < maxRetries) {
        const waitSec = 3;
        console.log(`Waiting ${waitSec} seconds before retrying...`);
        await new Promise((resolve) => setTimeout(resolve, waitSec * 1000));
      } else {
        console.error('❌ All database connection attempts failed. Exiting...');
        reportError(error, { tags: { phase: 'startup' } });
        await flushMonitoring();
        process.exit(1);
      }
    }
  }
};

startServer();

/**
 * Graceful shutdown: on deploy/restart Render sends SIGTERM. Stop taking new requests, let the
 * ones in flight (payments, orders) finish, then close the database and Redis connections.
 */
let shuttingDown = false;
const shutdown = async (signal: string, code = 0) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received: shutting down gracefully...`);
  stopCartReminderJob();
  stopReorderJob();
  stopRewardsJob();
  stopExpiryJob();
  stopStockAlertJob();

  // Hard stop if something hangs (Render waits about 30 s before killing the process).
  setTimeout(() => {
    console.error('Shutdown took too long, forcing exit');
    process.exit(code || 1);
  }, 25_000).unref();

  if (server) {
    await new Promise<void>((resolve) => {
      server!.close(() => resolve());
      server!.closeIdleConnections(); // idle keep-alive sockets would otherwise hold close() open
    });
  }
  await Promise.allSettled([prisma.$disconnect(), closeRedis(), flushMonitoring()]);
  console.log('👋 Shutdown complete');
  process.exit(code);
};

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

// A crash leaves the process in an unknown state: report it, then restart cleanly.
// (With Sentry on, its own handlers capture these; we only make sure it is sent before exiting.)
process.on('unhandledRejection', (err) => {
  console.error('Unhandled Rejection! Shutting down...', err);
  void shutdown('unhandledRejection', 1);
});
process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception! Shutting down...', err);
  void shutdown('uncaughtException', 1);
});
