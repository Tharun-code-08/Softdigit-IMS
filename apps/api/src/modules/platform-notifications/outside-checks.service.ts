import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFile } from 'fs/promises';
import * as tls from 'tls';
import { OpsSignalsService } from '../../common/ops-signals/ops-signals.service';
import { OtpService } from '../../common/otp/otp.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PlatformWhatsApp } from '../../common/whatsapp/platform-whatsapp';
import { PrismaService } from '../../prisma/prisma.service';
import type { OutsideInput } from './ops-alerts.service';

const PAYMENT_WINDOW_HOURS = 12;
const WHATSAPP_CACHE_MS = 30 * 60_000;
const SITE_TIMEOUT_MS = 10_000;
const DAY = 86_400_000;
const HEARTBEAT_KEY = 'platform.heartbeat_state';

export type BackupStatus = { lastBackupAt: Date | null; lastBackupBytes: number | null; lastRestoreDrillAt: Date | null; lastRestoreDrillResult: string | null; source: string | null; error: string | null };
export type HeartbeatState = { configured: boolean; lastPingAt: string | null; lastOk: boolean | null; lastError: string | null };

/** The site addresses to check: PLATFORM_SITE_URLS (comma separated), https only unless a test sets otherwise. */
export function siteUrls(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\/[^\s/]+/i.test(s))
    .slice(0, 10);
}

/** The backup status file the server's backup and restore-drill scripts write (see release-12.md). */
export function parseBackupStatus(text: string, source: string): BackupStatus {
  const v = JSON.parse(text) as Record<string, unknown>;
  const date = (x: unknown) => (typeof x === 'string' && !Number.isNaN(Date.parse(x)) ? new Date(x) : null);
  return {
    lastBackupAt: date(v.lastBackupAt),
    lastBackupBytes: typeof v.lastBackupBytes === 'number' ? v.lastBackupBytes : null,
    lastRestoreDrillAt: date(v.lastRestoreDrillAt),
    lastRestoreDrillResult: typeof v.lastRestoreDrillResult === 'string' ? v.lastRestoreDrillResult.slice(0, 200) : null,
    source,
    error: null,
  };
}

/**
 * Release 12: readings of things outside the server, for the scheduled check. Every part is optional: a part that is
 * not set up is left out (no alert), and one that cannot be read is left out with a warning in the log, so a broken
 * reading never opens a false alert. The outside heartbeat is pinged after each check, and is off until its address
 * (PLATFORM_HEARTBEAT_URL) is set.
 */
@Injectable()
export class OutsideChecksService {
  private readonly logger = new Logger(OutsideChecksService.name);
  private readonly whatsapp: PlatformWhatsApp;
  private whatsappCache: { at: number; value: NonNullable<OutsideInput['whatsapp']> } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Optional() private readonly signals?: OpsSignalsService,
    @Optional() private readonly otp?: OtpService,
  ) {
    this.whatsapp = new PlatformWhatsApp(config);
  }

  private env(name: string) {
    return this.config.get<string>(name)?.trim() || undefined;
  }

  async collect(now = new Date()): Promise<OutsideInput> {
    const [payments, whatsapp, signInCodes, push, sites, backups] = await Promise.all([
      this.payments(now),
      this.whatsappState(now),
      this.signInCodes(now),
      this.push(now),
      this.sites(now),
      this.backupStatus().then((b) => (b.source && !b.error ? { lastBackupAt: b.lastBackupAt, lastRestoreDrillAt: b.lastRestoreDrillAt } : undefined)),
    ]);
    return {
      ...(payments ? { payments } : {}),
      ...(whatsapp ? { whatsapp } : {}),
      ...(signInCodes ? { signInCodes } : {}),
      ...(push ? { push } : {}),
      ...(sites.length ? { sites } : {}),
      ...(backups ? { backups } : {}),
    };
  }

  private async payments(now: Date): Promise<OutsideInput['payments'] | undefined> {
    if (!this.signals || !this.env('RAZORPAY_KEY_ID')) return undefined;
    try {
      const since = new Date(now.getTime() - PAYMENT_WINDOW_HOURS * 3_600_000);
      const [paymentsStarted, lastWebhookAt, badSignaturesLastHour] = await Promise.all([
        TenantContext.runWithSystemAccess(() => this.prisma.subscriptionPayment.count({ where: { createdAt: { gte: since } } })),
        this.signals.last('payment_webhook_ok'),
        this.signals.count('payment_webhook_bad_signature', 1, now.getTime()),
      ]);
      if (badSignaturesLastHour === null) return undefined;
      return { lastWebhookAt, paymentsStarted, windowHours: PAYMENT_WINDOW_HOURS, badSignaturesLastHour };
    } catch (error) {
      this.logger.warn(`Payment webhook check not read: ${(error as Error).message}`);
      return undefined;
    }
  }

  private async whatsappState(now: Date): Promise<OutsideInput['whatsapp'] | undefined> {
    if (!this.whatsapp.configured()) return undefined;
    if (this.whatsappCache && now.getTime() - this.whatsappCache.at < WHATSAPP_CACHE_MS) return this.whatsappCache.value;
    try {
      const [sender, template] = await Promise.all([this.whatsapp.senderStatus(), this.whatsapp.loginTemplateStatus()]);
      this.whatsappCache = { at: now.getTime(), value: { sender, template } };
      return this.whatsappCache.value;
    } catch (error) {
      this.logger.warn(`WhatsApp check not read: ${(error as Error).message}`);
      return undefined;
    }
  }

  private async signInCodes(now: Date): Promise<OutsideInput['signInCodes'] | undefined> {
    if (!this.signals) return undefined;
    const [failedLastHour, sentLast24h] = await Promise.all([this.signals.count('sign_in_code_failed', 1, now.getTime()), this.signals.count('sign_in_code_sent', 24, now.getTime())]);
    if (failedLastHour === null || sentLast24h === null) return undefined;
    return { failedLastHour, sentLast24h, dailyCap: this.otp?.dailyTextCap ?? 0 };
  }

  private async push(now: Date): Promise<OutsideInput['push'] | undefined> {
    if (!this.signals) return undefined;
    const failedLastHour = await this.signals.count('push_failed', 1, now.getTime());
    return failedLastHour === null ? undefined : { failedLastHour };
  }

  /** Each address in PLATFORM_SITE_URLS: does it answer (below 500), and how many days its certificate has left. */
  async sites(now = new Date()): Promise<NonNullable<OutsideInput['sites']>> {
    return Promise.all(siteUrls(this.env('PLATFORM_SITE_URLS')).map((url) => this.probe(url, now)));
  }

  private async probe(url: string, now: Date) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SITE_TIMEOUT_MS);
    let ok = false;
    let detail = '';
    try {
      const res = await fetch(url, { method: 'GET', redirect: 'follow', signal: controller.signal });
      ok = res.status < 500;
      detail = `HTTP ${res.status}`;
    } catch (error) {
      detail = controller.signal.aborted ? `no answer in ${SITE_TIMEOUT_MS / 1000} s` : `could not connect: ${(error as Error).message}`.slice(0, 150);
    } finally {
      clearTimeout(timer);
    }
    const certDaysLeft = url.toLowerCase().startsWith('https://') ? await this.certDaysLeft(new URL(url), now) : null;
    return { url, ok, detail, certDaysLeft };
  }

  private certDaysLeft(url: URL, now: Date): Promise<number | null> {
    return new Promise((resolve) => {
      const socket = tls.connect({ host: url.hostname, port: Number(url.port) || 443, servername: url.hostname, timeout: SITE_TIMEOUT_MS }, () => {
        const cert = socket.getPeerCertificate();
        socket.end();
        const validTo = cert?.valid_to ? Date.parse(cert.valid_to) : NaN;
        resolve(Number.isNaN(validTo) ? null : Math.floor((validTo - now.getTime()) / DAY));
      });
      socket.on('error', () => resolve(null));
      socket.on('timeout', () => {
        socket.destroy();
        resolve(null);
      });
    });
  }

  /** The status file written by the backup and restore-drill scripts (PLATFORM_BACKUP_STATUS_FILE). */
  async backupStatus(): Promise<BackupStatus> {
    const file = this.env('PLATFORM_BACKUP_STATUS_FILE');
    const empty: BackupStatus = { lastBackupAt: null, lastBackupBytes: null, lastRestoreDrillAt: null, lastRestoreDrillResult: null, source: null, error: null };
    if (!file) return empty;
    try {
      return parseBackupStatus(await readFile(file, 'utf8'), file);
    } catch (error) {
      return { ...empty, source: file, error: `Could not read the status file: ${(error as Error).message}`.slice(0, 200) };
    }
  }

  /** The last ping, from whichever process ran the check (kept in system settings). */
  async heartbeatState(): Promise<HeartbeatState> {
    const row = await TenantContext.runWithSystemAccess(() => this.prisma.systemSetting.findUnique({ where: { key: HEARTBEAT_KEY }, select: { value: true } }));
    const v = (row?.value ?? {}) as Partial<HeartbeatState>;
    return { configured: Boolean(this.env('PLATFORM_HEARTBEAT_URL')), lastPingAt: v.lastPingAt ?? null, lastOk: v.lastOk ?? null, lastError: v.lastError ?? null };
  }

  /**
   * Tells the outside monitor this server is alive (PLATFORM_HEARTBEAT_URL; off until set). If the server or its
   * scheduler stops, the pings stop and the monitor (not this server) raises the alarm.
   */
  async pingHeartbeat(now = new Date()): Promise<HeartbeatState> {
    const url = this.env('PLATFORM_HEARTBEAT_URL');
    if (!url) return { configured: false, lastPingAt: null, lastOk: null, lastError: null };
    let state: HeartbeatState;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SITE_TIMEOUT_MS);
    try {
      const res = await fetch(url, { method: 'GET', signal: controller.signal });
      state = { configured: true, lastPingAt: now.toISOString(), lastOk: res.ok, lastError: res.ok ? null : `HTTP ${res.status}` };
    } catch (error) {
      state = { configured: true, lastPingAt: now.toISOString(), lastOk: false, lastError: (error as Error).message.slice(0, 200) };
      this.logger.warn(`Heartbeat ping failed: ${(error as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
    const value = { lastPingAt: state.lastPingAt, lastOk: state.lastOk, lastError: state.lastError };
    await TenantContext.runWithSystemAccess(() =>
      this.prisma.systemSetting.upsert({ where: { key: HEARTBEAT_KEY }, create: { key: HEARTBEAT_KEY, value }, update: { value } }),
    ).catch((error: Error) => this.logger.warn(`Heartbeat state not stored: ${error.message}`));
    return state;
  }
}
