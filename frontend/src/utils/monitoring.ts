/**
 * Error tracking for the shop (Sentry). Off unless VITE_SENTRY_DSN is set at build time.
 *
 * Sentry's code (~30 KB) is only downloaded once the page is idle, so it never slows the first
 * load. Errors that happen before that are queued and sent once it is ready.
 * Privacy: no IPs, cookies, form inputs or URL query strings are sent.
 */
import type * as SentryNS from '@sentry/react';

type Extra = Record<string, unknown>;

const DSN = import.meta.env.VITE_SENTRY_DSN as string | undefined;
let sentry: typeof SentryNS | null = null;
const queue: [unknown, Extra | undefined][] = [];

export const reportError = (error: unknown, extra?: Extra) => {
  if (!DSN || !import.meta.env.PROD) return;
  if (sentry) sentry.captureException(error, extra ? { extra } : undefined);
  else if (queue.length < 20) queue.push([error, extra]);
};

const stripQuery = (url?: string) => (url ? url.split('?')[0] : url);

export const initMonitoring = () => {
  if (!DSN || !import.meta.env.PROD) return;

  // Catch early errors until Sentry takes over with its own handlers.
  const onError = (e: ErrorEvent) => reportError(e.error ?? e.message);
  const onRejection = (e: PromiseRejectionEvent) => reportError(e.reason);
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);

  const load = () =>
    import('@sentry/react')
      .then((S) => {
        S.init({
          dsn: DSN,
          environment: (import.meta.env.VITE_SENTRY_ENVIRONMENT as string) || 'production',
          release: __APP_VERSION__,
          dataCollection: { userInfo: false, cookies: false, httpBodies: [], urlQueryParams: false },
          // Noise from browser extensions, flaky mobile networks and old browsers.
          ignoreErrors: [
            'ResizeObserver loop',
            'Non-Error promise rejection captured',
            /^Network Error$/,
            /Load failed$/,
            /^Failed to fetch$/,
            'AbortError',
          ],
          denyUrls: [/extensions\//i, /^chrome:\/\//i, /^moz-extension:\/\//i, /^safari-(web-)?extension:/i],
          beforeSend(event) {
            if (event.request) {
              event.request.url = stripQuery(event.request.url);
              delete event.request.query_string;
              delete event.request.cookies;
            }
            return event;
          },
          beforeBreadcrumb(crumb) {
            if (crumb.data?.url) crumb.data.url = stripQuery(String(crumb.data.url));
            if (crumb.data?.to) crumb.data.to = stripQuery(String(crumb.data.to));
            if (crumb.data?.from) crumb.data.from = stripQuery(String(crumb.data.from));
            // Never record what was typed or clicked inside form fields.
            if (crumb.category === 'ui.input') return null;
            return crumb;
          },
        });
        window.removeEventListener('error', onError);
        window.removeEventListener('unhandledrejection', onRejection);
        sentry = S;
        for (const [err, extra] of queue.splice(0)) S.captureException(err, extra ? { extra } : undefined);
      })
      .catch(() => {
        /* blocked by an ad-blocker or offline: nothing to do */
      });

  if ('requestIdleCallback' in window) window.requestIdleCallback(() => void load(), { timeout: 5000 });
  else setTimeout(() => void load(), 3000);
};
