import type { INestApplication } from '@nestjs/common';
import { MessageDirection } from '@prisma/client';
import { TenantContext } from '../../src/common/tenant/tenant-context';
import { WhatsAppAdapter } from '../../src/modules/agent-platform/channels/whatsapp/whatsapp.adapter';
import { ConversationService } from '../../src/modules/agent-platform/conversation/conversation.service';
import { PrismaService } from '../../src/prisma/prisma.service';

const asSystem = <T>(fn: () => PromiseLike<T>) => TenantContext.runWithSystemAccess(async () => await fn());

/** What arrived on the person's phone, as WhatsApp would show it. */
export type Shown =
  | { kind: 'text'; body: string }
  | { kind: 'buttons'; body: string; buttons: Array<{ id: string; title: string }> }
  | { kind: 'list'; body: string; buttonText: string; sectionTitle?: string; rows: Array<{ id: string; title: string; description?: string }> }
  | { kind: 'form'; body: string; cta: string; flowKey: string; token: string; screen: string; data: Record<string, unknown> }
  | { kind: 'document'; filename: string; caption?: string; bytes: number; isPdf: boolean };

/**
 * A stand-in for one person's WhatsApp, for end-to-end runs with a real database: what the person types or taps goes into the real
 * conversation code, and what comes back is captured where Meta's API would be called (the adapter), so the replies are exactly what a
 * phone would receive: text, buttons, lists, forms (with the data that fills them) and PDF files. Nothing is sent to Meta.
 */
export class FakePhone {
  readonly screen: Shown[] = [];
  private n = 0;
  private lastMark = 0;

  constructor(private readonly app: INestApplication, readonly number: string) {
    // Every instance of the adapter (several modules provide their own): patch the class.
    const adapter = WhatsAppAdapter.prototype;
    // Only what is sent to this person's number: other numbers' queued messages (an earlier run's) are not on this phone.
    const push = (to: string, s: Shown) => {
      if (to === this.number) this.screen.push(s);
      return Promise.resolve({ providerMessageId: `wamid.out.${Date.now()}.${Math.random()}` });
    };
    adapter.isConfigured = () => true;
    adapter.markRead = async () => undefined;
    adapter.sendText = (m) => push(m.to, { kind: 'text', body: m.body });
    adapter.sendInteractive = (m) => push(m.to, { kind: 'buttons', body: m.body, buttons: m.buttons });
    adapter.sendList = (m) => push(m.to, { kind: 'list', body: m.body, buttonText: m.buttonText, sectionTitle: m.sectionTitle, rows: m.rows });
    adapter.sendFlow = (m) => push(m.to, { kind: 'form', body: m.body, cta: m.cta, flowKey: m.flowKey, token: m.token, screen: m.screen, data: m.data });
    adapter.sendDocument = (m) => push(m.to, { kind: 'document', filename: m.filename, caption: m.caption, bytes: m.buffer.length, isPdf: m.buffer.subarray(0, 4).toString() === '%PDF' });
  }

  /** The person types, or taps a button or a list row (its id is what WhatsApp sends). Returns everything that arrived in answer. */
  async say(text: string): Promise<Shown[]> {
    this.n += 1;
    await asSystem(() => this.app.get(ConversationService).handleInboundText({ waMessageId: `wamid.in.${this.number}.${this.n}.${Date.now()}`, from: this.number, text, timestamp: new Date() }));
    return this.settle();
  }

  /** The person fills in the last form and taps its button: Meta sends the values back with the token. */
  async submit(form: Extract<Shown, { kind: 'form' }>, values: Record<string, unknown>): Promise<Shown[]> {
    this.n += 1;
    const responseJson = JSON.stringify({ flow_token: form.token, ...values });
    await asSystem(() => this.app.get(ConversationService).handleInboundFlow({ waMessageId: `wamid.form.${this.number}.${this.n}.${Date.now()}`, from: this.number, responseJson, timestamp: new Date() }));
    return this.settle();
  }

  /** Waits until the replies stop coming (every queued message sent), then returns what arrived since the last call. */
  private async settle(): Promise<Shown[]> {
    const prisma = this.app.get(PrismaService);
    let stable = 0;
    let lastCount = -1;
    for (let i = 0; i < 200 && stable < 6; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const pending = await asSystem(() => prisma.message.count({ where: { direction: MessageDirection.OUT, status: 'QUEUED', conversation: { userChannelLink: { phoneNumber: this.number } } } }));
      const count = this.screen.length;
      stable = pending === 0 && count === lastCount ? stable + 1 : 0;
      lastCount = count;
    }
    const arrived = this.screen.slice(this.lastMark);
    this.lastMark = this.screen.length;
    return arrived;
  }
}

/** One reply as plain text, the way it reads on a phone, for a transcript. */
export function render(s: Shown): string {
  switch (s.kind) {
    case 'text':
      return s.body;
    case 'buttons':
      return `${s.body}\n   [ ${s.buttons.map((b) => b.title).join(' ]  [ ')} ]`;
    case 'list':
      return `${s.body}\n   ▾ ${s.buttonText}${s.sectionTitle ? ` (${s.sectionTitle})` : ''}\n${s.rows.map((r) => `     • ${r.title}${r.description ? `  — ${r.description}` : ''}`).join('\n')}`;
    case 'form':
      return `${s.body}\n   [ 📋 ${s.cta} ]   (form: ${s.flowKey})`;
    case 'document':
      return `📎 ${s.filename}${s.caption ? `  “${s.caption}”` : ''}  (${s.isPdf ? 'PDF' : 'not a PDF'}, ${s.bytes} bytes)`;
  }
}

export const buttonId = (shown: Shown[], titlePart: string): string | undefined => {
  for (const s of shown) if (s.kind === 'buttons') for (const b of s.buttons) if (b.title.includes(titlePart)) return b.id;
  return undefined;
};
export const rowId = (shown: Shown[], titlePart: string): string | undefined => {
  for (const s of shown) if (s.kind === 'list') for (const r of s.rows) if (r.title.includes(titlePart)) return r.id;
  return undefined;
};
export const formOf = (shown: Shown[]): Extract<Shown, { kind: 'form' }> | undefined => shown.find((s): s is Extract<Shown, { kind: 'form' }> => s.kind === 'form');
