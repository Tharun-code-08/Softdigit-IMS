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

export type MetaTemplate = { id: string; name: string; status: string; language: string; category?: string; rejectedReason: string | null };

const TIMEOUT_MS = 30_000;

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

  /**
   * Uploads a file for a template example (Meta's resumable upload) and returns its handle.
   * Used once per template: the header example a reviewer sees.
   */
  async uploadExampleFile(token: string, file: Buffer, filename: string, mimeType: string): Promise<string> {
    const start = new URL(`${this.baseUrl()}/${encodeURIComponent(this.appId())}/uploads`);
    start.searchParams.set('file_name', filename);
    start.searchParams.set('file_length', String(file.length));
    start.searchParams.set('file_type', mimeType);
    const session = (await this.request('POST', start, token)) as { id?: string };
    if (!session.id) throw new MetaGraphError('Meta did not start the upload', 502);
    const uploaded = (await this.request('POST', new URL(`${this.baseUrl()}/${session.id}`), undefined, file, {
      authorization: `OAuth ${token}`,
      file_offset: '0',
    })) as { h?: string };
    if (!uploaded.h) throw new MetaGraphError('Meta did not return the uploaded file', 502);
    return uploaded.h;
  }

  /** A template of the business account by name (any language), or null. */
  async findTemplate(wabaId: string, token: string, name: string): Promise<MetaTemplate | null> {
    const url = new URL(`${this.baseUrl()}/${encodeURIComponent(wabaId)}/message_templates`);
    url.searchParams.set('name', name);
    url.searchParams.set('fields', 'id,name,status,language,rejected_reason');
    const body = (await this.request('GET', url, token)) as { data?: Array<Record<string, string>> };
    const row = (body.data ?? []).find((t) => t.name === name);
    return row ? { id: String(row.id), name: row.name, status: String(row.status ?? 'PENDING'), language: row.language ?? '', rejectedReason: row.rejected_reason ?? null } : null;
  }

  /** Every language of the template with this name. */
  async templatesNamed(wabaId: string, token: string, name: string): Promise<MetaTemplate[]> {
    const url = new URL(`${this.baseUrl()}/${encodeURIComponent(wabaId)}/message_templates`);
    url.searchParams.set('name', name);
    url.searchParams.set('fields', 'id,name,status,language,category,rejected_reason');
    const body = (await this.request('GET', url, token)) as { data?: Array<Record<string, string>> };
    return (body.data ?? []).filter((row) => row.name === name).map((row) => ({ id: String(row.id), name: row.name, status: String(row.status ?? 'PENDING'), language: row.language ?? '', category: row.category, rejectedReason: row.rejected_reason ?? null }));
  }

  /** Removes the template of this name, in every language. */
  async deleteTemplate(wabaId: string, token: string, name: string): Promise<void> {
    const url = new URL(`${this.baseUrl()}/${encodeURIComponent(wabaId)}/message_templates`);
    url.searchParams.set('name', name);
    await this.request('DELETE', url, token);
  }

  async createTemplate(wabaId: string, token: string, request: unknown): Promise<{ id: string; status: string }> {
    const body = (await this.request('POST', new URL(`${this.baseUrl()}/${encodeURIComponent(wabaId)}/message_templates`), token, request)) as {
      id?: string;
      status?: string;
    };
    if (!body.id) throw new MetaGraphError('Meta did not create the template', 502);
    return { id: String(body.id), status: String(body.status ?? 'PENDING') };
  }

  /** Uploads a file to the number's media store; the id is good for 30 days. */
  async uploadMedia(phoneNumberId: string, token: string, file: Buffer, filename: string, mimeType: string): Promise<string> {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mimeType);
    form.append('file', new Blob([new Uint8Array(file)], { type: mimeType }), filename);
    const body = (await this.request('POST', new URL(`${this.baseUrl()}/${encodeURIComponent(phoneNumberId)}/media`), token, form)) as { id?: string };
    if (!body.id) throw new MetaGraphError('Meta did not accept the file', 502);
    return String(body.id);
  }

  /** Sends an approved template message from the number; returns Meta's message id. */
  async sendTemplate(phoneNumberId: string, token: string, to: string, name: string, language: string, components: unknown[]): Promise<string> {
    const body = (await this.request('POST', new URL(`${this.baseUrl()}/${encodeURIComponent(phoneNumberId)}/messages`), token, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'template',
      template: { name, language: { code: language }, components },
    })) as { messages?: Array<{ id?: string }> };
    const id = body.messages?.[0]?.id;
    if (!id) throw new MetaGraphError('Meta did not return a message id', 502);
    return id;
  }

  /** A plain text reply. Meta allows it only within 24 hours of the customer's last message. */
  async sendText(phoneNumberId: string, token: string, to: string, text: string): Promise<string | null> {
    const body = (await this.request('POST', new URL(`${this.baseUrl()}/${encodeURIComponent(phoneNumberId)}/messages`), token, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'text',
      text: { body: text },
    })) as { messages?: Array<{ id?: string }> };
    return body.messages?.[0]?.id ?? null;
  }

  /** A picture or a file that was uploaded first. Within the same 24 hours as a text. */
  async sendMedia(phoneNumberId: string, token: string, to: string, type: 'image' | 'document', mediaId: string, more: { caption?: string; filename?: string } = {}): Promise<string | null> {
    const body = (await this.request('POST', new URL(`${this.baseUrl()}/${encodeURIComponent(phoneNumberId)}/messages`), token, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type,
      [type]: { id: mediaId, ...(more.caption ? { caption: more.caption } : {}), ...(type === 'document' && more.filename ? { filename: more.filename } : {}) },
    })) as { messages?: Array<{ id?: string }> };
    return body.messages?.[0]?.id ?? null;
  }

  /** A question with rows to tap, at most ten. */
  async sendList(phoneNumberId: string, token: string, to: string, text: string, button: string, rows: Array<{ id: string; title: string }>): Promise<void> {
    await this.request('POST', new URL(`${this.baseUrl()}/${encodeURIComponent(phoneNumberId)}/messages`), token, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'interactive',
      interactive: { type: 'list', body: { text }, action: { button, sections: [{ rows }] } },
    });
  }

  private async request(
    method: 'GET' | 'POST' | 'DELETE',
    url: URL,
    token?: string,
    body?: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const raw = body instanceof FormData || Buffer.isBuffer(body);
      const res = await fetch(url, {
        method,
        signal: controller.signal,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body !== undefined && !raw ? { 'content-type': 'application/json' } : {}),
          ...extraHeaders,
        },
        body: body === undefined ? undefined : body instanceof FormData ? body : Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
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
