import type * as SentryNS from '@sentry/node';
import { env } from './env.js';

/**
 * Error tracking. With SENTRY_DSN set, unexpected server errors (5xx), crashes and background
 * job failures are sent to Sentry with the route and user id. Without it, errors are only logged.
 *
 * Privacy: no request bodies, cookies, auth headers, IPs or emails are sent; query strings are
 * dropped (unsubscribe/reset links carry tokens there).
 */

let enabled = false;
// Loaded only when SENTRY_DSN is set, so the server doesn't carry the SDK's memory otherwise.
let Sentry: typeof SentryNS | null = null;

const SECRET_HEADERS = /^(authorization|cookie|set-cookie|x-owner-|x-razorpay-signature|authkey|x-api-key)/i;
const stripQuery = (url?: string) => (url ? url.split('?')[0] : url);

export const initMonitoring = async () => {
  if (enabled || !env.SENTRY_DSN) return;
  Sentry = await import('@sentry/node');
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT || env.NODE_ENV,
    release: env.RENDER_GIT_COMMIT,
    // Collect no user info, cookies, bodies or query strings; only harmless request headers.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpBodies: [],
      urlQueryParams: false,
      httpHeaders: { request: { allow: ['user-agent', 'content-type', 'referer'] }, response: false },
    },
    // Errors only; no performance tracing (keeps the free plan quota for errors).
    beforeSend(event) {
      if (event.request) {
        delete event.request.data;
        delete event.request.cookies;
        delete event.request.query_string;
        event.request.url = stripQuery(event.request.url);
        if (event.request.headers) {
          for (const k of Object.keys(event.request.headers)) if (SECRET_HEADERS.test(k)) delete event.request.headers[k];
        }
      }
      if (event.user) event.user = { id: event.user.id };
      return event;
    },
    beforeBreadcrumb(crumb) {
      if (crumb.data?.url) crumb.data.url = stripQuery(String(crumb.data.url));
      return crumb;
    },
  });
  enabled = true;
  console.log('🛰️  Error tracking on (Sentry)');
};

export const isMonitoringEnabled = () => enabled;

/** Report an unexpected error. Safe to call when Sentry is off (it just does nothing). */
export const reportError = (
  err: unknown,
  context: { tags?: Record<string, string | undefined>; extra?: Record<string, unknown>; userId?: string } = {}
) => {
  if (!enabled || !Sentry) return;
  const S = Sentry;
  S.withScope((scope) => {
    for (const [k, v] of Object.entries(context.tags || {})) if (v) scope.setTag(k, v);
    if (context.extra) scope.setExtras(context.extra);
    if (context.userId) scope.setUser({ id: context.userId });
    S.captureException(err);
  });
};

/** Wait (briefly) for queued error reports to be sent, e.g. before the process exits. */
export const flushMonitoring = async (ms = 2000) => {
  if (!enabled || !Sentry) return;
  try {
    await Sentry.flush(ms);
  } catch {
    /* never block shutdown on error reporting */
  }
};
