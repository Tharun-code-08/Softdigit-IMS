import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { RequestContextStore } from './request-context';
import { readNativeClient } from '../auth/app-session';
import { readAppVersion } from '../auth/app-version';
import { parseTraceparent } from '../observability/traceparent';

export type RequestContextRequest = Request & {
  requestId?: string;
  traceparent?: string | null;
  user?: { id?: string; shopId?: string | null };
};

/** Hook invoked on response `finish`, after the user/shop have been resolved. */
export type RequestContextFinishHook = (info: {
  req: RequestContextRequest;
  res: Response;
  requestId: string;
  traceparent: string | null;
  startedAt: number;
  userId: string | null;
  shopId: string | null;
  /** The phone app and its version; both null for anything that is not a phone app. */
  client: string | null;
  appVersion: string | null;
}) => void;

/**
 * Builds the per-request context middleware shared by the production bootstrap
 * (main.ts) and the e2e bootstrap so both environments resolve `requestId`,
 * propagate the AsyncLocalStorage context, and behave identically. An optional
 * `onFinish` hook lets callers add environment-specific concerns (e.g. the
 * production HTTP access log) without forking the core logic.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function requestContextMiddleware(onFinish?: RequestContextFinishHook) {
  return (req: RequestContextRequest, res: Response, next: NextFunction) => {
    // requestId becomes the outbox correlation_id (uuid column), so only a
    // well-formed UUID from the client is accepted; anything else is replaced.
    const inboundRequestId = req.headers['x-request-id'];
    const requestId =
      typeof inboundRequestId === 'string' && UUID_RE.test(inboundRequestId)
        ? inboundRequestId
        : randomUUID();
    // W3C traceparent: accept as-is when valid so downstream calls (and Sentry
    // breadcrumbs) can reuse the same trace id. Otherwise drop it; we don't
    // synthesize a fake trace just to mirror back.
    const traceparent = parseTraceparent(req.headers['traceparent'] as string | undefined);
    // req.ip honours 'trust proxy' (main.ts): the address the trusted proxy saw. The leftmost
    // X-Forwarded-For entry is whatever the client chose to send, so it is never read directly.
    const ipAddress = req.ip || req.socket.remoteAddress || null;
    const userAgent =
      typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null;

    // A client-chosen key for "this request, once": printable ASCII, not too long.
    const rawKey = req.headers['idempotency-key'] ?? req.headers['x-idempotency-key'];
    const keyText = (Array.isArray(rawKey) ? rawKey[0] : rawKey)?.trim();
    const idempotencyKey = keyText && keyText.length <= 128 && /^[\x21-\x7e]+$/.test(keyText) ? keyText : null;

    const { client } = readNativeClient(req.headers);
    const appVersion = client ? readAppVersion(req.headers) : null;

    req.requestId = requestId;
    req.traceparent = traceparent;
    res.setHeader('x-request-id', requestId);
    if (traceparent) {
      res.setHeader('traceparent', traceparent);
    }
    const startedAt = Date.now();

    RequestContextStore.run(
      { requestId, traceparent, userId: null, shopId: null, ipAddress, userAgent, idempotencyKey, client, appVersion },
      () => {
        res.on('finish', () => {
          const userId = req.user?.id ?? null;
          const shopId = req.user?.shopId ?? null;
          RequestContextStore.patch({ userId, shopId });
          onFinish?.({ req, res, requestId, traceparent, startedAt, userId, shopId, client, appVersion });
        });
        next();
      },
    );
  };
}
