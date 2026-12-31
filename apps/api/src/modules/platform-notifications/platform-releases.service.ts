import { BadRequestException, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { currentRelease } from '../../common/config/config-compatibility';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { OutsideChecksService } from './outside-checks.service';
import { parsePhoneSwitches, phoneSwitchRows, type PhoneSwitches } from './phone-switches';

export const MIN_VERSIONS_KEY = 'platform.min_app_versions';
export const PHONE_SWITCHES_KEY = 'platform.phone_app_switches';
export type MinVersions = { android: string | null; ios: string | null; desktop: string | null };
/** What the server holds a phone build to: the minimum versions and the switched-off sections. */
export type PhoneRules = { min: MinVersions; switches: PhoneSwitches };
/** How long a phone request may be answered from the last read; a change made on this server is seen at once. */
const PHONE_RULES_TTL_MS = 30_000;
const SEMVER = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

/** Reads the stored minimum versions leniently (anything not x.y.z is "no minimum"). */
export function parseMinVersions(value: unknown): MinVersions {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const pick = (x: unknown) => (typeof x === 'string' && SEMVER.test(x) ? x : null);
  return { android: pick(v.android), ios: pick(v.ios), desktop: pick(v.desktop) };
}

export function validateMinVersions(input: Record<string, unknown>): MinVersions {
  const problems: string[] = [];
  for (const k of ['android', 'ios', 'desktop']) {
    const x = input[k];
    if (x !== null && x !== undefined && x !== '' && !(typeof x === 'string' && SEMVER.test(x))) problems.push(`${k}: a version like 2.4.0, or empty for no minimum.`);
  }
  if (problems.length) throw new BadRequestException({ code: 'MIN_VERSION_INVALID', message: 'The minimum versions are not valid.', details: problems });
  return parseMinVersions(input);
}

/** Compares x.y.z versions; a version that is not x.y.z sorts first. */
export function compareVersions(a: string, b: string) {
  const pa = a.split(/[.+-]/).slice(0, 3).map((n) => Number(n) || 0);
  const pb = b.split(/[.+-]/).slice(0, 3).map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

/**
 * Release 12 "Releases & backups": the releases the API has run (each start records APP_VERSION / APP_COMMIT_SHA),
 * the last database backup and restore drill (from the backup scripts' status file), the phone app versions in use,
 * the minimum app versions (a setting the apps read; below it they ask the person to update), and the sections of the
 * phone app that are switched off.
 */
@Injectable()
export class PlatformReleasesService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PlatformReleasesService.name);
  private cachedRules: { at: number; rules: Promise<PhoneRules> } | null = null;
  private lastRules: PhoneRules = { min: parseMinVersions(null), switches: {} };

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly outside: OutsideChecksService,
  ) {}

  private sys<T>(work: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(work);
  }

  onApplicationBootstrap() {
    void this.recordBoot().catch((error: Error) => this.logger.warn(`Release not recorded: ${error.message}`));
  }

  /** Records the running release once (first seen), and when it was last started. Nothing when the deploy sets no version. */
  async recordBoot(now = new Date()) {
    const version = this.config.get<string>('APP_VERSION')?.trim().slice(0, 80) ?? '';
    const commitSha = this.config.get<string>('APP_COMMIT_SHA')?.trim().slice(0, 40) ?? '';
    if (!version && !commitSha) return null;
    return this.sys(() =>
      this.prisma.platformRelease.upsert({
        where: { version_commitSha: { version: version || 'unversioned', commitSha } },
        create: { version: version || 'unversioned', commitSha, source: 'boot', firstSeenAt: now, lastSeenAt: now },
        update: { lastSeenAt: now },
      }),
    );
  }

  /** A release recorded by hand (a phone or desktop release, a server deploy without APP_VERSION), with notes. */
  addRelease(tx: Prisma.TransactionClient, input: { version: string; commitSha?: string; notes: string }, adminEmail: string) {
    return tx.platformRelease.upsert({
      where: { version_commitSha: { version: input.version, commitSha: input.commitSha ?? '' } },
      create: { version: input.version, commitSha: input.commitSha ?? '', source: 'admin', notes: input.notes, recordedByEmail: adminEmail },
      update: { notes: input.notes, recordedByEmail: adminEmail },
    });
  }

  async minVersions(): Promise<MinVersions> {
    const row = await this.sys(() => this.prisma.systemSetting.findUnique({ where: { key: MIN_VERSIONS_KEY }, select: { value: true } }));
    return parseMinVersions(row?.value);
  }

  saveMinVersions(tx: Prisma.TransactionClient, value: MinVersions, adminId: string) {
    const json = value as unknown as Prisma.InputJsonValue;
    return tx.systemSetting.upsert({ where: { key: MIN_VERSIONS_KEY }, create: { key: MIN_VERSIONS_KEY, value: json, createdById: adminId, updatedById: adminId }, update: { value: json, updatedById: adminId } });
  }

  async phoneSwitches(): Promise<PhoneSwitches> {
    const row = await this.sys(() => this.prisma.systemSetting.findUnique({ where: { key: PHONE_SWITCHES_KEY }, select: { value: true } }));
    return parsePhoneSwitches(row?.value);
  }

  savePhoneSwitches(tx: Prisma.TransactionClient, value: PhoneSwitches, adminId: string) {
    const json = value as unknown as Prisma.InputJsonValue;
    return tx.systemSetting.upsert({ where: { key: PHONE_SWITCHES_KEY }, create: { key: PHONE_SWITCHES_KEY, value: json, createdById: adminId, updatedById: adminId }, update: { value: json, updatedById: adminId } });
  }

  /**
   * The rules for phone requests, read once for many of them. Never rejects: when the settings cannot be read, the last
   * ones read stand (none at first), and they are asked for again after the same pause.
   */
  phoneRules(now = Date.now()): Promise<PhoneRules> {
    if (this.cachedRules && now - this.cachedRules.at < PHONE_RULES_TTL_MS) return this.cachedRules.rules;
    const rules = Promise.all([this.minVersions(), this.phoneSwitches()]).then(
      ([min, switches]) => (this.lastRules = { min, switches }),
      (error: Error) => {
        this.logger.warn(`Phone app settings not read: ${error.message}`);
        return this.lastRules;
      },
    );
    this.cachedRules = { at: now, rules };
    return rules;
  }

  /** After a change is saved, so the next phone request reads it. */
  forgetPhoneRules() {
    this.cachedRules = null;
  }

  /** Phone app versions on devices used in the last 30 days, and how many are below the minimum. */
  async appVersions(min: MinVersions, now = new Date()) {
    const since = new Date(now.getTime() - 30 * 86_400_000);
    const rows = await this.sys(() =>
      this.prisma.deviceRegistration.groupBy({ by: ['platform', 'appVersion'], where: { isActive: true, lastActiveAt: { gte: since }, platform: { in: ['ANDROID', 'IOS'] } }, _count: { _all: true } }),
    );
    const out = (platform: 'ANDROID' | 'IOS', minimum: string | null) => {
      const versions = rows
        .filter((r) => r.platform === platform)
        .map((r) => ({ version: r.appVersion ?? 'unknown', devices: r._count._all }))
        .sort((a, b) => (a.version === 'unknown' ? 1 : b.version === 'unknown' ? -1 : compareVersions(b.version, a.version)));
      const below = minimum ? versions.filter((v) => v.version !== 'unknown' && compareVersions(v.version, minimum) < 0).reduce((n, v) => n + v.devices, 0) : 0;
      return { versions, devices: versions.reduce((n, v) => n + v.devices, 0), belowMinimum: below };
    };
    return { android: out('ANDROID', min.android), ios: out('IOS', min.ios), desktop: { reported: false, why: 'The desktop app does not report its version yet.' } };
  }

  async overview(now = new Date()) {
    const [releases, backups, min, heartbeat, switches] = await Promise.all([
      this.sys(() => this.prisma.platformRelease.findMany({ orderBy: { firstSeenAt: 'desc' }, take: 30 })),
      this.outside.backupStatus(),
      this.minVersions(),
      this.outside.heartbeatState(),
      this.phoneSwitches(),
    ]);
    return {
      running: currentRelease(),
      releases,
      backups: {
        ...backups,
        configured: Boolean(backups.source),
        backupAgeHours: backups.lastBackupAt ? Math.floor((now.getTime() - backups.lastBackupAt.getTime()) / 3_600_000) : null,
        restoreDrillAgeDays: backups.lastRestoreDrillAt ? Math.floor((now.getTime() - backups.lastRestoreDrillAt.getTime()) / 86_400_000) : null,
      },
      minimumVersions: min,
      phoneSwitches: phoneSwitchRows(switches),
      apps: await this.appVersions(min, now),
      heartbeat,
      sites: await this.outside.sites(now),
    };
  }
}
