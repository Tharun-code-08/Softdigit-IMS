import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChatChannel } from '@prisma/client';
import type { ChannelAdapter, OutboundInteractive, OutboundText, SendResult } from '../channel-adapter.interface';

type MetaSendResponse = {
  messages?: Array<{ id?: string }>;
  error?: { message?: string; code?: number; type?: string };
};

/** A pre-approved WhatsApp template send (business-initiated, outside the 24h window). */
export type OutboundTemplate = {
  /** Destination E.164 digits, no "+". */
  to: string;
  /** Meta-approved template name. */
  name: string;
  /** Must match the approved template's language exactly, e.g. "en" / "en_US". */
  languageCode: string;
  /**
   * Full Meta `components` array. Callers build the exact shape the approved
   * template requires (body parameters, buttons, …); the adapter stays
   * template-agnostic. Omit for a template with no parameters.
   */
  components?: unknown[];
};

/**
 * Meta WhatsApp Cloud API adapter. Credentials come from env (the shared
 * platform number for MVP); per-tenant ChannelAccount rows take over later.
 */
/** A downloaded WhatsApp file. */
export type MediaDownload = { buffer: Buffer; mimeType: string };

/** A file that cannot be taken, with words for the user. */
export class MediaError extends Error {
  constructor(readonly reason: 'too_large' | 'invalid', message: string) {
    super(message);
  }
}

/** Hosts Meta serves WhatsApp media from. */
const META_MEDIA_HOST = /(^|\.)(fbsbx\.com|facebook\.com|fbcdn\.net|whatsapp\.net)$/i;
const MEDIA_TIMEOUT_MS = 30_000;
import { toWhatsAppText } from './whatsapp-format';

@Injectable()
export class WhatsAppAdapter implements ChannelAdapter {
  readonly channel = ChatChannel.WHATSAPP;

  private readonly logger = new Logger(WhatsAppAdapter.name);

  /** Set once Meta refuses the typing sign, so it is not tried on every message. */
  private typingUnsupported = false;

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    return Boolean(this.phoneNumberId() && this.accessToken());
  }

  async sendText(message: OutboundText): Promise<SendResult> {
    return this.postMessage({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: message.to,
      type: 'text',
      text: { preview_url: false, body: toWhatsAppText(message.body) },
    });
  }

  /**
   * Send an interactive button message (up to 3 quick-reply buttons). Meta
   * requires the 24h service window to be open; use sendTemplate for
   * business-initiated sends outside that window.
   */
  async sendInteractive(message: OutboundInteractive): Promise<SendResult> {
    const buttons = message.buttons.slice(0, 3).map((b) => ({
      type: 'reply',
      reply: { id: b.id.slice(0, 256), title: b.title.slice(0, 20) },
    }));
    return this.postMessage({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: message.to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: toWhatsAppText(message.body) },
        action: { buttons },
      },
    });
  }

  /**
   * The double blue tick on a message the person sent, and (when Meta offers it) the "typing…" sign that stays until
   * we reply or about 25 seconds pass. Best effort, never throws: a failed tick must not fail a turn. If Meta rejects
   * the typing sign (an older Graph version), later calls send the tick alone.
   */
  async markRead(waMessageId: string, options: { typing?: boolean } = {}): Promise<void> {
    if (!this.isConfigured() || !waMessageId) return;
    const base = { messaging_product: 'whatsapp', status: 'read', message_id: waMessageId };
    try {
      if (options.typing && !this.typingUnsupported) {
        try {
          await this.postRaw({ ...base, typing_indicator: { type: 'text' } });
          return;
        } catch (err) {
          this.typingUnsupported = true;
          this.logger.warn(`WhatsApp typing indicator is not accepted, sending read receipts only: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      await this.postRaw(base);
    } catch (err) {
      this.logger.debug(`Could not mark a WhatsApp message as read: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * Send a pre-approved template message. Required for business-initiated
   * sends (OTP, alerts) outside the 24h service window — Meta rejects plain
   * text there. See docs/event-platform/provider-capability-matrix.md.
   */
  async sendTemplate(message: OutboundTemplate): Promise<SendResult> {
    return this.postMessage({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: message.to,
      type: 'template',
      template: {
        name: message.name,
        language: { code: message.languageCode },
        ...(message.components && message.components.length
          ? { components: message.components }
          : {}),
      },
    });
  }

  /**
   * A file a user sent (AI-5): Meta's media endpoint gives a short-lived URL, which is fetched with the same token.
   * The size Meta reports is checked before downloading and the bytes again after; the URL must be Meta's own
   * (https, a Meta host), so a changed API response cannot make the server fetch anything else.
   */
  async downloadMedia(mediaId: string, maxBytes: number): Promise<MediaDownload> {
    if (!this.isConfigured()) throw new Error('WhatsApp adapter is not configured');
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(mediaId)) throw new MediaError('invalid', 'That file could not be found.');
    const meta = (await this.getJson(`${this.apiUrl()}/${mediaId}`)) as { url?: string; mime_type?: string; file_size?: number };
    if (typeof meta.file_size === 'number' && meta.file_size > maxBytes) throw new MediaError('too_large', 'That file is too large.');
    let url: URL;
    try {
      url = new URL(meta.url ?? '');
    } catch {
      throw new MediaError('invalid', 'That file could not be downloaded.');
    }
    if (url.protocol !== 'https:' || !META_MEDIA_HOST.test(url.hostname)) throw new MediaError('invalid', 'That file could not be downloaded.');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), MEDIA_TIMEOUT_MS);
    try {
      const res = await fetch(url, { signal: controller.signal, headers: { authorization: `Bearer ${this.accessToken()}` }, redirect: 'error' });
      if (!res.ok) throw new Error(`Meta media download failed (${res.status})`);
      const declared = Number(res.headers.get('content-length') ?? 0);
      if (declared > maxBytes) throw new MediaError('too_large', 'That file is too large.');
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length > maxBytes) throw new MediaError('too_large', 'That file is too large.');
      return { buffer, mimeType: (meta.mime_type ?? res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase() };
    } finally {
      clearTimeout(timeout);
    }
  }

  private async getJson(url: string): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs());
    try {
      const res = await fetch(url, { signal: controller.signal, headers: { authorization: `Bearer ${this.accessToken()}` } });
      const payload = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!res.ok) throw new Error(`Meta media lookup failed (${res.status}): ${payload.error?.message ?? 'unknown error'}`);
      return payload;
    } finally {
      clearTimeout(timeout);
    }
  }

  /** A call to the messages endpoint whose answer is only success or failure (read receipts, typing). */
  private async postRaw(body: Record<string, unknown>): Promise<void> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs());
    try {
      const res = await fetch(`${this.apiUrl()}/${this.phoneNumberId()}/messages`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.accessToken()}` },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as MetaSendResponse;
        throw new Error(`Meta call failed (${res.status}): ${payload.error?.message ?? 'unknown error'}`);
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  private async postMessage(body: Record<string, unknown>): Promise<SendResult> {
    if (!this.isConfigured()) {
      throw new Error(
        'WhatsApp adapter is not configured (WHATSAPP_PHONE_NUMBER_ID / WHATSAPP_ACCESS_TOKEN missing)',
      );
    }

    const url = `${this.apiUrl()}/${this.phoneNumberId()}/messages`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs());
    try {
      const res = await fetch(url, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.accessToken()}`,
        },
        body: JSON.stringify(body),
      });
      const payload = (await res.json().catch(() => ({}))) as MetaSendResponse;
      if (!res.ok) {
        throw new Error(
          `Meta send failed (${res.status}): ${payload.error?.message ?? 'unknown error'}`,
        );
      }
      return { providerMessageId: payload.messages?.[0]?.id ?? null };
    } finally {
      clearTimeout(timeout);
    }
  }

  private apiUrl(): string {
    return (
      this.config.get<string>('WHATSAPP_API_URL')?.trim().replace(/\/+$/, '') ||
      'https://graph.facebook.com/v20.0'
    );
  }

  private phoneNumberId(): string {
    return this.config.get<string>('WHATSAPP_PHONE_NUMBER_ID')?.trim() ?? '';
  }

  private accessToken(): string {
    return this.config.get<string>('WHATSAPP_ACCESS_TOKEN')?.trim() ?? '';
  }

  private timeoutMs(): number {
    return Number(this.config.get<string | number>('NOTIFICATIONS_TIMEOUT_MS') ?? 5_000);
  }
}
