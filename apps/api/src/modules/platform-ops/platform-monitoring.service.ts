import { Injectable } from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { OpsPagerService, PAGER_KEY, validatePager } from '../platform-notifications/ops-pager.service';
import { OpsQueuesService } from '../platform-notifications/ops-queues.service';
import { phoneSwitchRows, validatePhoneSwitches } from '../platform-notifications/phone-switches';
import { MIN_VERSIONS_KEY, PHONE_SWITCHES_KEY, PlatformReleasesService, validateMinVersions } from '../platform-notifications/platform-releases.service';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { runOnce } from '../platform/platform-once';
import type { AddReleaseDto, MinVersionsDto, PagerSettingsDto, PhoneSwitchesDto } from './platform-ops.dto';

/** Release 12: on-call paging, the Schedules page, and Releases & backups. Every change has a reason and runs once. */
@Injectable()
export class PlatformMonitoringService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pager: OpsPagerService,
    private readonly queues: OpsQueuesService,
    private readonly releases: PlatformReleasesService,
    private readonly audit: PlatformAuditService,
  ) {}

  pagerView() {
    return this.pager.settings();
  }

  async setPager(admin: RequestUser, dto: PagerSettingsDto) {
    const value = validatePager(dto);
    const outcome = await runOnce(this.prisma, { scope: 'platform_ops_pager', requestId: dto.requestId, payload: { value, reason: dto.reason }, adminId: admin.id }, async (tx) => {
      const before = (await tx.systemSetting.findUnique({ where: { key: PAGER_KEY }, select: { value: true } }))?.value ?? null;
      await this.pager.save(tx, value, admin.id);
      return { before };
    });
    if (!outcome.replayed) {
      // Addresses and numbers stay out of the trail: counts only.
      await this.audit.logPlatformAction({
        userId: admin.id, adminEmail: admin.email, action: 'platform_ops_pager_set', entityType: 'SystemSetting', entityId: PAGER_KEY, reason: dto.reason, auditAction: AuditAction.UPDATE,
        extra: { emails: value.emails.length, whatsappNumbers: value.whatsappNumbers.length, repeatMinutes: value.repeatMinutes, hadBefore: outcome.value.before !== null },
      });
    }
    return { ...(await this.pager.settings()), replayed: outcome.replayed };
  }

  async testPager(admin: RequestUser) {
    const results = await this.pager.test();
    await this.audit.logPlatformAction({ userId: admin.id, adminEmail: admin.email, action: 'platform_ops_pager_test', entityType: 'SystemSetting', entityId: PAGER_KEY, extra: { sent: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length } });
    return { results };
  }

  schedules() {
    return this.queues.schedules();
  }

  releasesView() {
    return this.releases.overview();
  }

  async addRelease(admin: RequestUser, dto: AddReleaseDto) {
    const outcome = await runOnce(this.prisma, { scope: 'platform_release_add', requestId: dto.requestId, payload: { version: dto.version, commitSha: dto.commitSha ?? '', notes: dto.notes, reason: dto.reason }, adminId: admin.id }, (tx) =>
      this.releases.addRelease(tx, dto, admin.email).then((r) => ({ id: r.id })),
    );
    if (!outcome.replayed) {
      await this.audit.logPlatformAction({ userId: admin.id, adminEmail: admin.email, action: 'platform_release_add', entityType: 'PlatformRelease', entityId: outcome.value.id, reason: dto.reason, auditAction: AuditAction.CREATE, extra: { version: dto.version, commitSha: dto.commitSha ?? null } });
    }
    return { ...(await this.releases.overview()), replayed: outcome.replayed };
  }

  async setMinVersions(admin: RequestUser, dto: MinVersionsDto) {
    const value = validateMinVersions({ android: dto.android, ios: dto.ios, desktop: dto.desktop });
    const outcome = await runOnce(this.prisma, { scope: 'platform_min_versions', requestId: dto.requestId, payload: { value, reason: dto.reason }, adminId: admin.id }, async (tx: Prisma.TransactionClient) => {
      const before = (await tx.systemSetting.findUnique({ where: { key: MIN_VERSIONS_KEY }, select: { value: true } }))?.value ?? null;
      await this.releases.saveMinVersions(tx, value, admin.id);
      return { before };
    });
    // After the commit, so that the next phone request reads the new value.
    this.releases.forgetPhoneRules();
    if (!outcome.replayed) {
      await this.audit.logPlatformAction({ userId: admin.id, adminEmail: admin.email, action: 'platform_min_versions_set', entityType: 'SystemSetting', entityId: MIN_VERSIONS_KEY, reason: dto.reason, auditAction: AuditAction.UPDATE, oldValues: { value: outcome.value.before }, extra: { value } });
    }
    return { minimumVersions: value, replayed: outcome.replayed };
  }

  async setPhoneSwitches(admin: RequestUser, dto: PhoneSwitchesDto) {
    const value = validatePhoneSwitches(dto.switches);
    const rows = phoneSwitchRows(value);
    const outcome = await runOnce(this.prisma, { scope: 'platform_phone_switches', requestId: dto.requestId, payload: { value: rows, reason: dto.reason }, adminId: admin.id }, async (tx: Prisma.TransactionClient) => {
      const before = (await tx.systemSetting.findUnique({ where: { key: PHONE_SWITCHES_KEY }, select: { value: true } }))?.value ?? null;
      await this.releases.savePhoneSwitches(tx, value, admin.id);
      return { before };
    });
    this.releases.forgetPhoneRules();
    if (!outcome.replayed) {
      await this.audit.logPlatformAction({ userId: admin.id, adminEmail: admin.email, action: 'platform_phone_switches_set', entityType: 'SystemSetting', entityId: PHONE_SWITCHES_KEY, reason: dto.reason, auditAction: AuditAction.UPDATE, oldValues: { value: outcome.value.before }, extra: { value: rows } });
    }
    return { phoneSwitches: rows, replayed: outcome.replayed };
  }
}
