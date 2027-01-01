import { AsyncLocalStorage } from 'node:async_hooks';
import type { ClientCapability } from '../auth/app-session';

/**
 * Per-request context propagated via Node's AsyncLocalStorage. Anything stored
 * here is available across async boundaries within the same HTTP request without
 * threading it through every function call.
 */
export type RequestContext = {
  requestId: string;
  /** W3C trace parent header (https://www.w3.org/TR/trace-context/) when present. */
  traceparent?: string | null;
  userId?: string | null;
  shopId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  supportSessionId?: string | null;
  /** The caller's Idempotency-Key header, when it sent a usable one; email sends use it so a repeated request sends once. */
  idempotencyKey?: string | null;
  /** Which phone app is asking ('mobile-app' or 'hr-app') and its `X-App-Version`; not set for anything else. */
  client?: string | null;
  appVersion?: string | null;
  /** What that build of the app can handle; empty for anything else. */
  capabilities?: readonly ClientCapability[];
  /** B6.2a: the API key the request authenticated with (recorded on audit rows). */
  apiKeyId?: string | null;
  /** Warnings for whoever made the request, by key (see RequestWarnings); sent back in the X-Warnings header. */
  warnings?: Map<string, string>;
};

const storage = new AsyncLocalStorage<RequestContext>();

export const RequestContextStore = {
  run<T>(context: RequestContext, fn: () => T): T {
    return storage.run(context, fn);
  },
  get(): RequestContext | undefined {
    return storage.getStore();
  },
  getRequestId(): string | undefined {
    return storage.getStore()?.requestId;
  },
  /** Mutate the context for the current request (e.g. once auth resolves the user). */
  patch(patch: Partial<RequestContext>): void {
    const current = storage.getStore();
    if (!current) return;
    Object.assign(current, patch);
  },
};
