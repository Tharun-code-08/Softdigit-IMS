import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';

/** The authentication template the platform number sends sign-in codes with (Meta's fixed wording, a "Copy code" button). */
export const LOGIN_CODE_TEMPLATE = 'softdigit_login_code';
const DISPLAY_CACHE_MS = 6 * 60 * 60_000;

/** A code that did not go out on WhatsApp: the caller says "try again" or offers SMS. */
export class WhatsAppCodeError extends Error {}

type MetaError = { error?: { message?: string; code?: number } };

/**
 * Softdigit's own WhatsApp number (the AI Assistant number, WHATSAPP_PHONE_NUMBER_ID), used
 * outside conversations: its dialable number for "message us" links, and two-step sign-in
 * codes sent as an approved authentication template.
 */
export class PlatformWhatsApp {
  private readonly logger = new Logger('PlatformWhatsApp');
  private display: { value: string | null; at: number } | null = null;

  constructor(private readonly config: ConfigService) {}

  private get(name: string): string {
    return this.config.get<string>(name)?.trim() ?? '';
  }

  private apiUrl(): string {
    return this.get('WHATSAPP_API_URL').replace(/\/+$/, '') || 'https://graph.facebook.com/v20.0';
  }

  configured(): boolean {
    return Boolean(this.get('WHATSAPP_PHONE_NUMBER_ID') && this.get('WHATSAPP_ACCESS_TOKEN'));
  }

  private async call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Record<string, unknown>> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetch(`${this.apiUrl()}/${path}`, {
        method,
        signal: controller.signal,
        headers: { authorization: `Bearer ${this.get('WHATSAPP_ACCESS_TOKEN')}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const payload = (await res.json().catch(() => ({}))) as Record<string, unknown> & MetaError;
      if (!res.ok) {
        const err = new WhatsAppCodeError(payload.error?.message ?? `Meta returned ${res.status}`);
        (err as WhatsAppCodeError & { code?: number }).code = payload.error?.code;
        throw err;
      }
      return payload;
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * The platform number as people dial it ("+91 98765 43210"): WHATSAPP_DISPLAY_NUMBER when set,
   * else read from Meta once and kept for a few hours. Null when it cannot be found.
   */
  async displayNumber(): Promise<string | null> {
    const fixed = this.get('WHATSAPP_DISPLAY_NUMBER');
    if (fixed) return fixed;
    if (!this.configured()) return null;
    if (this.display && Date.now() - this.display.at < DISPLAY_CACHE_MS) return this.display.value;
    try {
      const row = await this.call('GET', `${this.get('WHATSAPP_PHONE_NUMBER_ID')}?fields=display_phone_number`);
      const value = typeof row.display_phone_number === 'string' ? row.display_phone_number : null;
      this.display = { value, at: Date.now() };
      return value;
    } catch (err) {
      this.logger.warn(`Could not read the platform WhatsApp number: ${(err as Error).message}`);
      this.display = { value: null, at: Date.now() - DISPLAY_CACHE_MS + 5 * 60_000 };
      return null;
    }
  }

  /** The platform number's connection status and quality rating, as Meta reports them (release 12 check). */
  async senderStatus(): Promise<{ status: string | null; quality: string | null }> {
    const row = await this.call('GET', `${this.get('WHATSAPP_PHONE_NUMBER_ID')}?fields=status,quality_rating`);
    return { status: typeof row.status === 'string' ? row.status : null, quality: typeof row.quality_rating === 'string' ? row.quality_rating : null };
  }

  /** The sign-in code template's review status; null status when it does not exist. Needs WHATSAPP_PLATFORM_WABA_ID. */
  async loginTemplateStatus(): Promise<{ status: string | null } | null> {
    const waba = this.get('WHATSAPP_PLATFORM_WABA_ID');
    if (!waba) return null;
    const row = await this.call('GET', `${waba}/message_templates?name=${LOGIN_CODE_TEMPLATE}&fields=name,status`);
    const list = Array.isArray(row.data) ? (row.data as { name?: string; status?: string }[]) : [];
    return { status: list.find((t) => t.name === LOGIN_CODE_TEMPLATE)?.status ?? null };
  }

  /**
   * An alert to an on-call number as an approved utility template (release 12). The template is set with
   * PLATFORM_ALERT_WHATSAPP_TEMPLATE and takes two body parameters: the alert title and what was observed.
   */
  async sendAlert(phoneE164: string, template: string, language: string, title: string, observed: string): Promise<void> {
    if (!this.configured()) throw new WhatsAppCodeError('WhatsApp is not set up');
    await this.call('POST', `${this.get('WHATSAPP_PHONE_NUMBER_ID')}/messages`, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: phoneE164.replace(/^\+/, ''),
      type: 'template',
      template: { name: template, language: { code: language }, components: [{ type: 'body', parameters: [{ type: 'text', text: title.slice(0, 200) }, { type: 'text', text: observed.slice(0, 200) }] }] },
    });
  }

  /**
   * Sends a sign-in code (E.164 with "+") as the authentication template. When Meta says the
   * template does not exist and WHATSAPP_PLATFORM_WABA_ID is set, it is created and the send is
   * retried once (Meta usually approves authentication templates within minutes).
   */
  async sendLoginCode(phoneE164: string, code: string): Promise<void> {
    if (!this.configured()) throw new WhatsAppCodeError('WhatsApp is not set up');
    const send = () =>
      this.call('POST', `${this.get('WHATSAPP_PHONE_NUMBER_ID')}/messages`, {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: phoneE164.replace(/^\+/, ''),
        type: 'template',
        template: {
          name: LOGIN_CODE_TEMPLATE,
          language: { code: 'en' },
          components: [
            { type: 'body', parameters: [{ type: 'text', text: code }] },
            { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
          ],
        },
      });
    try {
      await send();
    } catch (err) {
      const missing = (err as { code?: number }).code === 132001;
      const waba = this.get('WHATSAPP_PLATFORM_WABA_ID');
      if (!missing || !waba) throw err;
      await this.call('POST', `${waba}/message_templates`, {
        name: LOGIN_CODE_TEMPLATE,
        language: 'en',
        category: 'AUTHENTICATION',
        components: [
          { type: 'BODY', add_security_recommendation: true },
          { type: 'FOOTER', code_expiration_minutes: 10 },
          { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', text: 'Copy code' }] },
        ],
      }).catch((createErr: Error) => this.logger.warn(`Creating ${LOGIN_CODE_TEMPLATE} failed: ${createErr.message}`));
      throw new WhatsAppCodeError('The WhatsApp code message is being set up. Use the text-message code for now.');
    }
  }
}
