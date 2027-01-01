import { Logger } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { RequestContextStore } from '../context/request-context';

let initialized = false;

/**
 * Takes what somebody sent out of an event: a request body can hold bank numbers, salaries, passwords or codes. Sentry
 * gets the error, the route and ids only (docs/platform-admin/data-processors.md).
 */
export function withoutRequestContent<T extends { request?: { data?: unknown; cookies?: unknown; query_string?: unknown; url?: string; headers?: Record<string, string> } }>(event: T): T {
  if (event.request) {
    const { request } = event;
    delete request.data;
    delete request.cookies;
    delete request.query_string;
    // The address carries the query too, and so does the page it was asked from: tokens and what was searched for.
    if (request.url) request.url = withoutQuery(request.url);
    for (const [name, value] of Object.entries(request.headers ?? {})) {
      if (name.toLowerCase() === 'referer') request.headers![name] = withoutQuery(value);
    }
  }
  return event;
}

const withoutQuery = (url: string) => url.split('?')[0]!;

/**
 * Initialize Sentry once at boot. No-op if SENTRY_DSN is not set so dev/test
 * environments don't accidentally ship local errors upstream.
 */
export function initSentry(): boolean {
  if (initialized) return true;
  const dsn = process.env.SENTRY_DSN?.trim();
  if (!dsn) return false;
  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV ?? 'development',
    release: process.env.SENTRY_RELEASE ?? undefined,
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? '0'),
    beforeSend: withoutRequestContent,
    beforeSendTransaction: withoutRequestContent,
  });
  initialized = true;
  new Logger('Sentry').log('Sentry initialized');
  return true;
}

export function isSentryEnabled(): boolean {
  return initialized;
}

export function captureServerError(
  error: unknown,
  context: { requestId?: string | null; route?: string | null; userId?: string | null } = {},
): void {
  if (!initialized) return;
  Sentry.withScope((scope) => {
    if (context.requestId) scope.setTag('request_id', context.requestId);
    if (context.route) scope.setTag('route', context.route);
    if (context.userId) scope.setUser({ id: context.userId });
    const request = RequestContextStore.get();
    if (request?.client) {
      scope.setTag('client', request.client);
      scope.setTag('app_version', request.appVersion ?? 'unknown');
    }
    Sentry.captureException(error);
  });
}
