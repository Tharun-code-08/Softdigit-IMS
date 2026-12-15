import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { MailService } from '../../common/mail/mail.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PlatformWhatsApp } from '../../common/whatsapp/platform-whatsapp';
import { PrismaService } from '../../prisma/prisma.service';

export const PAGER_KEY = 'platform.ops_pager';

/** Who is paged for a critical alert, and how often it repeats until someone acknowledges it. SMS stays off. */
export type PagerSettings = { emails: string[]; whatsappNumbers: string[]; repeatMinutes: number };
export const DEFAULT_PAGER: PagerSettings = { emails: [], whatsappNumbers: [], repeatMinutes: 15 };

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const PHONE = /^\+[1-9]\d{7,14}$/;

/** Reads stored settings leniently: anything malformed is dropped. */
export function parsePager(value: unknown): PagerSettings {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<PagerSettings>;
  const list = (x: unknown, re: RegExp) => (Array.isArray(x) ? [...new Set(x.filter((s): s is string => typeof s === 'string' && re.test(s.trim())).map((s) => s.trim()))].slice(0, 5) : []);
  const repeat = Number.isInteger(v.repeatMinutes) && v.repeatMinutes! >= 5 && v.repeatMinutes! <= 240 ? v.repeatMinutes! : DEFAULT_PAGER.repeatMinutes;
  return { emails: list(v.emails, EMAIL), whatsappNumbers: list(v.whatsappNumbers, PHONE), repeatMinutes: repeat };
}

/** Strict check of a submitted setting: refuses what parsePager would silently drop. */
export function validatePager(input: { emails: string[]; whatsappNumbers: string[]; repeatMinutes: number }): PagerSettings {
  const problems: string[] = [];
  if (input.emails.length + input.whatsappNumbers.length === 0) problems.push('Give at least one email address or WhatsApp number.');
  if (input.emails.length > 5 || input.whatsappNumbers.length > 5) problems.push('At most 5 of each.');
  for (const e of input.emails) if (!EMAIL.test(e.trim())) problems.push(`Not an email address: ${e}`);
  for (const p of input.whatsappNumbers) if (!PHONE.test(p.trim())) problems.push(`Not a number with country code, like +919876543210: ${p}`);
  if (!Number.isInteger(input.repeatMinutes) || input.repeatMinutes < 5 || input.repeatMinutes > 240) problems.push('Repeat every 5 to 240 minutes.');
  if (problems.length) throw new BadRequestException({ code: 'PAGER_INVALID', message: 'The on-call settings are not valid.', details: problems });
  return parsePager(input);
}

export type ChannelResult = { channel: 'email' | 'whatsapp'; to: string; ok: boolean; error?: string };
export type PageRun = { quiet: boolean; paged: { key: string; pageCount: number; results: ChannelResult[] }[] };

/**
 * Release 12: a critical alert that nobody has acknowledged pages the on-call contacts (email and WhatsApp) at once
 * and again every `repeatMinutes` until someone acknowledges it or it resolves. Nothing is paged while a platform-wide
 * maintenance window is on (the alerts still open, and page once the window ends if they are still unacknowledged).
 * WhatsApp needs an approved Meta template (PLATFORM_ALERT_WHATSAPP_TEMPLATE); until then only email goes out.
 */
@Injectable()
export class OpsPagerService {
  private readonly logger = new Logger(OpsPagerService.name);
  private readonly whatsapp: PlatformWhatsApp;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Optional() private readonly mail?: MailService,
  ) {
    this.whatsapp = new PlatformWhatsApp(config);
  }

  private sys<T>(work: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(work);
  }

  private template() {
    return this.config.get<string>('PLATFORM_ALERT_WHATSAPP_TEMPLATE')?.trim() || null;
  }

  /** Which channels can send right now, for the settings page. */
  channels() {
    const template = this.template();
    return {
      email: { ready: Boolean(this.mail) },
      whatsapp: { ready: Boolean(template) && this.whatsapp.configured(), template, why: !this.whatsapp.configured() ? 'The platform WhatsApp number is not set up.' : !template ? 'Set PLATFORM_ALERT_WHATSAPP_TEMPLATE once Meta approves the alert template.' : null },
      sms: { ready: false, why: 'Off by decision.' },
    };
  }

  async settings() {
    const row = await this.sys(() => this.prisma.systemSetting.findUnique({ where: { key: PAGER_KEY }, select: { value: true, updatedAt: true } }));
    return { settings: parsePager(row?.value), updatedAt: row?.updatedAt ?? null, channels: this.channels() };
  }

  async save(tx: Prisma.TransactionClient, settings: PagerSettings, adminId: string) {
    const value = settings as unknown as Prisma.InputJsonValue;
    await tx.systemSetting.upsert({ where: { key: PAGER_KEY }, create: { key: PAGER_KEY, value, createdById: adminId, updatedById: adminId }, update: { value, updatedById: adminId } });
  }

  /** A platform-wide maintenance window is on now. */
  async quietNow(now: Date) {
    const on = await this.sys(() => this.prisma.platformMaintenanceWindow.count({ where: { scope: 'ALL', cancelledAt: null, startsAt: { lte: now }, endsAt: { gt: now } } }));
    return on > 0;
  }

  /** Pages every critical alert that is due. Each alert is claimed with one update, so two workers never page it twice. */
  async run(now = new Date()): Promise<PageRun> {
    if (await this.quietNow(now)) return { quiet: true, paged: [] };
    const { settings } = await this.settings();
    if (!settings.emails.length && !settings.whatsappNumbers.length) return { quiet: false, paged: [] };
    const cutoff = new Date(now.getTime() - settings.repeatMinutes * 60_000);
    const due = await this.sys(() =>
      this.prisma.platformOpsAlert.findMany({ where: { status: 'OPEN', severity: 'CRITICAL', OR: [{ lastPagedAt: null }, { lastPagedAt: { lte: cutoff } }] }, take: 20 }),
    );
    const paged: PageRun['paged'] = [];
    for (const alert of due) {
      const claimed = await this.sys(() =>
        this.prisma.platformOpsAlert.updateMany({
          where: { id: alert.id, status: 'OPEN', OR: [{ lastPagedAt: null }, { lastPagedAt: { lte: cutoff } }] },
          data: { lastPagedAt: now, pageCount: { increment: 1 } },
        }),
      );
      if (claimed.count === 0) continue;
      const pageCount = alert.pageCount + 1;
      const again = pageCount > 1 ? ` (page ${pageCount}, still not acknowledged)` : '';
      const results = await this.send(settings, `CRITICAL: ${alert.title}${again}`, alert.observed, alert.actionUrl);
      paged.push({ key: alert.key, pageCount, results });
    }
    return { quiet: false, paged };
  }

  /** The test button: one message on every channel, to the saved contacts or the ones being edited. */
  async test(settings?: PagerSettings): Promise<ChannelResult[]> {
    const s = settings ?? (await this.settings()).settings;
    if (!s.emails.length && !s.whatsappNumbers.length) throw new BadRequestException({ code: 'PAGER_EMPTY', message: 'Add an email address or a WhatsApp number first.' });
    return this.send(s, 'Test page from the Control Center', 'If you got this, critical alerts reach you here.', '/operations/alerts');
  }

  private async send(settings: PagerSettings, title: string, observed: string, actionUrl: string | null): Promise<ChannelResult[]> {
    const results: ChannelResult[] = [];
    const base = String(this.config.get('ADMIN_PUBLIC_URL') ?? '').trim().replace(/\/+$/, '');
    const link = base && actionUrl ? `${base}${actionUrl}` : null;
    for (const to of settings.emails) {
      try {
        if (!this.mail) throw new Error('Mail is not set up');
        const text = `${title}\n\n${observed}\n\n${link ? `Open: ${link}\n\n` : ''}Acknowledge it in the Control Center to stop the repeats.`;
        await this.mail.sendPlatformMail({ template: 'ops_page', to, subject: title.slice(0, 180), text, fromName: 'SoftdigitIMS Platform', kind: 'internal', html: `<p><strong>${escapeHtml(title)}</strong></p><p>${escapeHtml(observed)}</p>${link ? `<p><a href="${escapeHtml(link)}">Open the Control Center</a></p>` : ''}<p>Acknowledge it in the Control Center to stop the repeats.</p>` });
        results.push({ channel: 'email', to, ok: true });
      } catch (error) {
        results.push({ channel: 'email', to, ok: false, error: (error as Error).message.slice(0, 200) });
      }
    }
    const template = this.template();
    for (const to of settings.whatsappNumbers) {
      if (!template || !this.whatsapp.configured()) {
        results.push({ channel: 'whatsapp', to: maskNumber(to), ok: false, error: this.channels().whatsapp.why ?? 'Not ready' });
        continue;
      }
      try {
        await this.whatsapp.sendAlert(to, template, this.config.get<string>('PLATFORM_ALERT_WHATSAPP_LANGUAGE')?.trim() || 'en', title, observed);
        results.push({ channel: 'whatsapp', to: maskNumber(to), ok: true });
      } catch (error) {
        results.push({ channel: 'whatsapp', to: maskNumber(to), ok: false, error: (error as Error).message.slice(0, 200) });
      }
    }
    const failed = results.filter((r) => !r.ok);
    if (failed.length) this.logger.warn(`Paging: ${failed.length} of ${results.length} sends failed`);
    return results;
  }
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** A number in results and logs: last four digits only. */
export function maskNumber(e164: string) {
  return `••••${e164.slice(-4)}`;
}
