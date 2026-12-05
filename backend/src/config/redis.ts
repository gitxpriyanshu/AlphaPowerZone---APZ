import { createClient } from 'redis';
import { env } from './env.js';

/**
 * Optional shared Redis (REDIS_URL). Used for rate limits so they hold across several backend
 * instances and restarts. Everything that uses it must keep working when Redis is down, so the
 * client never queues commands while disconnected: they fail fast and callers fall back.
 */

type Client = ReturnType<typeof createClient>;
let client: Client | null = null;
let lastErrorLog = 0;

export const getRedis = (): Client | null => {
  if (!env.REDIS_URL) return null;
  if (client) return client;

  client = createClient({
    url: env.REDIS_URL,
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 5_000,
      // Keep retrying in the background (max every 10 s); the app works without Redis meanwhile.
      reconnectStrategy: (retries) => Math.min(250 * 2 ** retries, 10_000),
    },
  });
  client.on('error', (e: Error) => {
    // A dead Redis would otherwise log on every reconnect attempt.
    if (Date.now() - lastErrorLog > 60_000) {
      lastErrorLog = Date.now();
      console.error('[Redis]', e.message);
    }
  });
  client.on('ready', () => console.log('🧠 Redis connected'));
  client.connect().catch(() => {
    /* reported by the error handler; reconnects on its own */
  });
  return client;
};

/** For the health check: UP, DOWN, or OFF when REDIS_URL isn't set. */
export const redisStatus = async (): Promise<'UP' | 'DOWN' | 'OFF'> => {
  const c = getRedis();
  if (!c) return 'OFF';
  if (!c.isReady) return 'DOWN';
  try {
    await withTimeout(c.ping(), 1_000);
    return 'UP';
  } catch {
    return 'DOWN';
  }
};

export const closeRedis = async () => {
  if (!client) return;
  try {
    if (client.isOpen) await withTimeout(client.quit(), 2_000);
  } catch {
    client.destroy();
  }
  client = null;
};

export const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e))
    );
  });
