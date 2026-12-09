/**
 * The Meta WhatsApp Cloud API calls the engine makes, for either number: the SoftDigit platform number (credentials
 * from env) or a workspace's own number (its stored token). Official Graph API only. Holds no state.
 */

export type GraphCredentials = { apiUrl: string; phoneNumberId: string; accessToken: string };
export type ListRow = { id: string; title: string; description?: string };
export type ReplyButton = { id: string; title: string };

export class IntakeMediaError extends Error {
  constructor(
    readonly reason: 'too_large' | 'invalid',
    message: string,
  ) {
    super(message);
  }
}

/** Hosts Meta serves WhatsApp media from: a changed API answer cannot make us fetch anything else. */
const META_MEDIA_HOST = /(^|\.)(fbsbx\.com|facebook\.com|fbcdn\.net|whatsapp\.net)$/i;
const SEND_TIMEOUT_MS = 10_000;
const MEDIA_TIMEOUT_MS = 30_000;

type Fetch = typeof fetch;

export class IntakeGraph {
  constructor(
    private readonly creds: GraphCredentials,
    private readonly fetchImpl: Fetch = fetch,
  ) {}

  sendText(to: string, body: string): Promise<string | null> {
    return this.send({ to, type: 'text', text: { preview_url: false, body: body.slice(0, 4096) } });
  }

  /** Up to three reply buttons (titles 20 characters at most). */
  sendButtons(to: string, body: string, buttons: ReplyButton[]): Promise<string | null> {
    return this.send({
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: body.slice(0, 1024) },
        action: { buttons: buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.id.slice(0, 256), title: b.title.slice(0, 20) } })) },
      },
    });
  }

  /** A list message: one button that opens up to ten rows (titles 24 characters, descriptions 72). */
  sendList(to: string, body: string, buttonText: string, rows: ListRow[]): Promise<string | null> {
    return this.send({
      to,
      type: 'interactive',
      interactive: {
        type: 'list',
        body: { text: body.slice(0, 1024) },
        action: {
          button: buttonText.slice(0, 20),
          sections: [
            {
              title: 'Document type',
              rows: rows.slice(0, 10).map((r) => ({ id: r.id.slice(0, 200), title: r.title.slice(0, 24), ...(r.description ? { description: r.description.slice(0, 72) } : {}) })),
            },
          ],
        },
      },
    });
  }

  /** An approved template: the only kind of message Meta accepts outside the 24-hour customer service window. */
  sendTemplate(to: string, name: string, languageCode: string, bodyParams: string[]): Promise<string | null> {
    return this.send({
      to,
      type: 'template',
      template: {
        name,
        language: { code: languageCode },
        ...(bodyParams.length ? { components: [{ type: 'body', parameters: bodyParams.map((text) => ({ type: 'text', text: text.slice(0, 1000) })) }] } : {}),
      },
    });
  }

  /**
   * A file a person sent. Meta's media URL lasts only minutes, so it is fetched as soon as the message arrives. The
   * size is checked before and after downloading, and the URL must be Meta's own (https, a Meta host).
   */
  async downloadMedia(mediaId: string, maxBytes: number): Promise<{ buffer: Buffer; mimeType: string }> {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(mediaId)) throw new IntakeMediaError('invalid', 'That file could not be found.');
    const meta = (await this.getJson(`${this.creds.apiUrl}/${mediaId}`)) as { url?: string; mime_type?: string; file_size?: number };
    if (typeof meta.file_size === 'number' && meta.file_size > maxBytes) throw new IntakeMediaError('too_large', 'That file is too large.');
    let url: URL;
    try {
      url = new URL(meta.url ?? '');
    } catch {
      throw new IntakeMediaError('invalid', 'That file could not be downloaded.');
    }
    if (url.protocol !== 'https:' || !META_MEDIA_HOST.test(url.hostname)) throw new IntakeMediaError('invalid', 'That file could not be downloaded.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MEDIA_TIMEOUT_MS);
    try {
      const res = await this.fetchImpl(url, { signal: controller.signal, headers: { authorization: `Bearer ${this.creds.accessToken}` }, redirect: 'error' });
      if (!res.ok) throw new Error(`Meta media download failed (${res.status})`);
      if (Number(res.headers.get('content-length') ?? 0) > maxBytes) throw new IntakeMediaError('too_large', 'That file is too large.');
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length > maxBytes) throw new IntakeMediaError('too_large', 'That file is too large.');
      return { buffer, mimeType: (meta.mime_type ?? res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase() };
    } finally {
      clearTimeout(timer);
    }
  }

  private async getJson(url: string): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
    try {
      const res = await this.fetchImpl(url, { signal: controller.signal, headers: { authorization: `Bearer ${this.creds.accessToken}` } });
      const payload = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!res.ok) throw new Error(`Meta media lookup failed (${res.status}): ${payload.error?.message ?? 'unknown error'}`);
      return payload;
    } finally {
      clearTimeout(timer);
    }
  }

  private async send(message: Record<string, unknown>): Promise<string | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
    try {
      const res = await this.fetchImpl(`${this.creds.apiUrl}/${this.creds.phoneNumberId}/messages`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.creds.accessToken}` },
        body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...message }),
      });
      const payload = (await res.json().catch(() => ({}))) as { messages?: Array<{ id?: string }>; error?: { message?: string } };
      if (!res.ok) throw new Error(`Meta send failed (${res.status}): ${payload.error?.message ?? 'unknown error'}`);
      return payload.messages?.[0]?.id ?? null;
    } finally {
      clearTimeout(timer);
    }
  }
}
