import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DEFAULT_META_GRAPH_URL } from './whatsapp-business.constants';

/** A Graph API refusal, with Meta's own message (safe to show: it names no secret). */
export class MetaGraphError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: number,
  ) {
    super(message);
  }
}

export type MetaTokenInfo = {
  isValid: boolean;
  appId: string | null;
  /** Business accounts the token may manage, from its granular scopes (empty when none are listed). */
  wabaIds: string[];
  scopes: string[];
};

export type MetaPhoneNumber = { id: string; displayPhoneNumber: string; verifiedName: string | null };

const TIMEOUT_MS = 15_000;

/**
 * The few Graph API calls connecting a workspace's own WhatsApp number needs (Meta Embedded
 * Signup). It holds no state: the caller passes the workspace's token to each call.
 */
@Injectable()
export class MetaGraphClient {
  constructor(private readonly config: ConfigService) {}

  private read(key: string): string {
    return String(this.config.get<string>(key) ?? process.env[key] ?? '').trim();
  }

  appId(): string {
    return this.read('META_APP_ID');
  }

  appSecret(): string {
    return this.read('WHATSAPP_APP_SECRET');
  }

  signupConfigId(): string {
    return this.read('WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID');
  }

  /** Whether Embedded Signup can run: the Meta app and its signup configuration are set. */
  isConfigured(): boolean {
    return Boolean(this.appId() && this.appSecret() && this.signupConfigId());
  }

  baseUrl(): string {
    return (this.read('WHATSAPP_BUSINESS_GRAPH_URL') || DEFAULT_META_GRAPH_URL).replace(/\/+$/, '');
  }

  /** The code Embedded Signup returned, exchanged for the business's access token. */
  async exchangeCode(code: string): Promise<string> {
    const url = new URL(`${this.baseUrl()}/oauth/access_token`);
    url.searchParams.set('client_id', this.appId());
    url.searchParams.set('client_secret', this.appSecret());
    url.searchParams.set('code', code);
    const body = (await this.request('GET', url)) as { access_token?: string };
    if (!body.access_token) throw new MetaGraphError('Meta did not return an access token', 502);
    return body.access_token;
  }

  /** What a token is for: its app, and the WhatsApp Business accounts it may manage. */
  async inspectToken(token: string): Promise<MetaTokenInfo> {
    const url = new URL(`${this.baseUrl()}/debug_token`);
    url.searchParams.set('input_token', token);
    url.searchParams.set('access_token', `${this.appId()}|${this.appSecret()}`);
    const body = (await this.request('GET', url)) as {
      data?: {
        is_valid?: boolean;
        app_id?: string;
        scopes?: string[];
        granular_scopes?: Array<{ scope?: string; target_ids?: string[] }>;
      };
    };
    const data = body.data ?? {};
    const wabaIds = new Set<string>();
    for (const scope of data.granular_scopes ?? []) {
      if (scope.scope === 'whatsapp_business_management' || scope.scope === 'whatsapp_business_messaging') {
        for (const id of scope.target_ids ?? []) wabaIds.add(String(id));
      }
    }
    return { isValid: data.is_valid === true, appId: data.app_id ? String(data.app_id) : null, wabaIds: [...wabaIds], scopes: data.scopes ?? [] };
  }

  async listPhoneNumbers(wabaId: string, token: string): Promise<MetaPhoneNumber[]> {
    const url = new URL(`${this.baseUrl()}/${encodeURIComponent(wabaId)}/phone_numbers`);
    url.searchParams.set('fields', 'id,display_phone_number,verified_name');
    const body = (await this.request('GET', url, token)) as {
      data?: Array<{ id?: string; display_phone_number?: string; verified_name?: string }>;
    };
    return (body.data ?? [])
      .filter((row) => row.id)
      .map((row) => ({ id: String(row.id), displayPhoneNumber: row.display_phone_number ?? '', verifiedName: row.verified_name ?? null }));
  }

  /** Subscribes the app to the business account, so its messages and delivery updates reach the webhook. */
  async subscribeApp(wabaId: string, token: string): Promise<void> {
    await this.request('POST', new URL(`${this.baseUrl()}/${encodeURIComponent(wabaId)}/subscribed_apps`), token);
  }

  async unsubscribeApp(wabaId: string, token: string): Promise<void> {
    await this.request('DELETE', new URL(`${this.baseUrl()}/${encodeURIComponent(wabaId)}/subscribed_apps`), token);
  }

  /** Registers a number that moved to the Cloud API, setting its two-step verification PIN. */
  async registerNumber(phoneNumberId: string, token: string, pin: string): Promise<void> {
    await this.request('POST', new URL(`${this.baseUrl()}/${encodeURIComponent(phoneNumberId)}/register`), token, {
      messaging_product: 'whatsapp',
      pin,
    });
  }

  private async request(method: 'GET' | 'POST' | 'DELETE', url: URL, token?: string, body?: unknown): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method,
        signal: controller.signal,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number; error_user_msg?: string } };
      if (!res.ok || payload.error) {
        const error = payload.error ?? {};
        throw new MetaGraphError(error.error_user_msg || error.message || `Meta refused the request (${res.status})`, res.status, error.code);
      }
      return payload;
    } catch (err) {
      if (err instanceof MetaGraphError) throw err;
      const aborted = (err as Error).name === 'AbortError';
      throw new MetaGraphError(aborted ? 'Meta did not answer in time' : 'Meta could not be reached', 504);
    } finally {
      clearTimeout(timer);
    }
  }
}
