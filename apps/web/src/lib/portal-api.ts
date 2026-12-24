import { publicAppOrigin } from '@/platform/desktop';

type ApiEnvelope<T> = {
  success?: boolean;
  data?: T;
  message?: string;
};

function portalBaseUrl(): string {
  const configured = import.meta.env.VITE_API_URL?.trim();
  if (!configured) return '/api/v1';
  return `${configured.replace(/\/$/, '')}/api/v1`;
}

/** The API's error envelope is `{ error: { message } }`; older responses put `message` at the top. */
export function extractErrorMessage(payload: unknown, fallback: string): string {
  if (payload && typeof payload === 'object') {
    const p = payload as { message?: string | string[]; error?: { message?: string | string[] } };
    const message = p.error?.message ?? p.message;
    if (Array.isArray(message)) return message.join(', ');
    if (typeof message === 'string' && message.trim()) return message;
  }
  return fallback;
}

async function portalRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  options?: { body?: unknown; params?: Record<string, string> },
): Promise<T> {
  const url = new URL(`${portalBaseUrl()}${path}`, window.location.origin);
  if (options?.params) {
    for (const [key, value] of Object.entries(options.params)) {
      url.searchParams.set(key, value);
    }
  }

  const res = await fetch(url.toString(), {
    method,
    headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
    body: method === 'POST' && options?.body != null ? JSON.stringify(options.body) : undefined,
    credentials: 'include',
  });

  const payload = (await res.json().catch(() => ({}))) as ApiEnvelope<T> & {
    message?: string | string[];
  };

  if (!res.ok) {
    // With the body, for getApiErrorCode.
    throw Object.assign(new Error(extractErrorMessage(payload, `Request failed (${res.status})`)), { data: payload });
  }

  if (payload && typeof payload === 'object' && 'data' in payload && payload.data !== undefined) {
    return payload.data as T;
  }

  return payload as T;
}

export function portalGet<T>(path: string, params?: Record<string, string>): Promise<T> {
  return portalRequest<T>('GET', path, { params });
}

export function portalPost<T>(path: string, body?: unknown): Promise<T> {
  return portalRequest<T>('POST', path, { body });
}

/**
 * Public supplier portal page. Suppliers enter their email there to receive a
 * personal (signed) quote link; this URL itself grants no access.
 */
export function supplierPortalSubmitUrl(rfqId?: string): string {
  // Suppliers open this in their own browser, so the desktop app must hand out
  // the hosted web app's address, not its local tauri.localhost one.
  const origin = publicAppOrigin();
  if (!rfqId) return `${origin}/supplier-portal/submit`;
  return `${origin}/supplier-portal/submit?rfq=${encodeURIComponent(rfqId)}`;
}
