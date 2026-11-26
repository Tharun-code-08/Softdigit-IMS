import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AuditAction, BackupJobStatus, BackupProvider, RestoreJobStatus, RestoreMode, RoleName } from '@prisma/client';
import { Queue } from 'bullmq';
import * as fs from 'fs/promises';
import * as path from 'path';
import { randomBytes, randomUUID } from 'crypto';
import type { RequestUser } from '../../common/types/request-user';
import { sha256Hex } from '../../common/utils/secret-crypto';
import { SubscriptionService } from '../billing/subscription.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { BACKUP_QUEUE, BACKUP_SCHEMA_VERSION } from './backup.constants';
import { GoogleDriveService } from './google-drive.service';
import { TenantBackupService } from './tenant-backup.service';
import { MailService } from '../../common/mail/mail.service';
import { isEncryptedBackup } from './backup-crypto';
import { TenantStorageService } from '../../common/observability/tenant-storage.service';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { BACKUP_FREQUENCY_KEY, BACKUP_KEEP_KEY, backupDue, backupScheduleFrom, backupsToPrune, type BackupSchedule } from './backup-schedule';

@Injectable()
export class BackupService {
  private readonly logger = new Logger(BackupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionService,
    private readonly tenantBackup: TenantBackupService,
    private readonly googleDrive: GoogleDriveService,
    private readonly mail: MailService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    @InjectQueue(BACKUP_QUEUE) private readonly backupQueue: Queue,
    @Optional() private readonly storageAccounting?: TenantStorageService,
  ) {}

  /**
   * The OAuth state travels through Google's redirect, so it is signed with a
   * key derived from (not equal to) JWT_SECRET and can never pass as an access token.
   */
  private oauthStateSecret() {
    return sha256Hex(Buffer.from(`${this.config.getOrThrow<string>('JWT_SECRET')}:backup-google-oauth-state`));
  }

  private backupDir() {
    return this.config.get<string>('BACKUP_STORAGE_DIR', './storage/backups');
  }

  private async writeAccountedBackup(companyId: string, key: string, buffer: Buffer) {
    const dir = this.backupDir(); const storagePath = path.join(dir, key);
    let wrote = false;
    const write = async () => { await fs.mkdir(path.dirname(storagePath), { recursive: true }); await fs.writeFile(storagePath, buffer, { mode: 0o600, flag: 'wx' }); wrote = true; };
    if (this.storageAccounting) await this.storageAccounting.store(companyId, TenantStorageService.localKind('backups', dir), key, buffer, write, async () => {
      if (!wrote) throw new Error('Uncertain backup file creation; retain accounting until inspection');
      try { await fs.unlink(storagePath); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    });
    else await write();
    return storagePath;
  }

  private featureEnabled() {
    const raw = this.config.get<string>('BACKUP_FEATURE_ENABLED', 'true');
    return raw !== 'false' && raw !== '0';
  }

  async assertBackupAccess(user: RequestUser) {
    if (!this.featureEnabled()) {
      throw new ForbiddenException('Backup feature is disabled');
    }
    if (!holdsPermission(user.permissions ?? [], 'security:manage')) {
      throw new ForbiddenException('You need the security:manage permission to manage backups');
    }
    if (user.supportSessionId) throw new ForbiddenException('Support sessions cannot access tenant backup data');
    const companyId = await this.subscriptions.resolveCompanyIdForUser(user);
    if (!companyId) throw new ForbiddenException('Organisation context is required');
    await this.subscriptions.assertFeature(companyId, 'backups');
    return companyId;
  }

  async getStatus(user: RequestUser) {
    const companyId = await this.assertBackupAccess(user);
    const credential = await this.prisma.backupProviderCredential.findUnique({
      where: { companyId_provider: { companyId, provider: BackupProvider.GOOGLE_DRIVE } },
    });
    const [latestArtifact, aggregates] = await Promise.all([
      this.prisma.backupArtifact.findFirst({
        where: { companyId },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.backupArtifact.aggregate({
        where: { companyId },
        _count: { id: true },
        _sum: { fileSize: true },
      }),
    ]);
    const missingKeys = this.googleDrive.missingConfigKeys();
    const totalStorageBytes = aggregates._sum.fileSize ?? BigInt(0);
    let encryptionReady = false;
    try { this.tenantBackup.assertEncryptionReady(); encryptionReady = true; } catch { /* status only; no key material is exposed */ }
    const [schedule, lastScheduled] = await Promise.all([
      this.getSchedule(companyId),
      this.prisma.backupJob.findFirst({
        where: { companyId, createdById: null },
        orderBy: { createdAt: 'desc' },
        select: { status: true, createdAt: true, completedAt: true, errorMessage: true },
      }),
    ]);
    return {
      schedule,
      lastScheduled: lastScheduled
        ? {
            status: lastScheduled.status,
            startedAt: lastScheduled.createdAt.toISOString(),
            completedAt: lastScheduled.completedAt?.toISOString() ?? null,
            errorMessage: lastScheduled.errorMessage,
          }
        : null,
      encryptionReady,
      googleDriveConfigured: this.googleDrive.isConfigured(),
      googleDriveConnected: Boolean(credential),
      googleDriveEmail: credential?.accountEmail ?? null,
      latestBackupAt: latestArtifact?.createdAt?.toISOString() ?? null,
      totalBackups: aggregates._count.id ?? 0,
      totalStorageBytes: totalStorageBytes.toString(),
      emailDeliveryConfigured: this.mail.isConfigured(),
      googleDriveConfigMissing: missingKeys,
      schemaVersion: BACKUP_SCHEMA_VERSION,
    };
  }

  async buildGoogleConnectUrl(user: RequestUser) {
    const companyId = await this.assertBackupAccess(user);
    // Backups to Google Drive are Plus only.
    await this.subscriptions.assertFeature(companyId, 'backup_automation');
    if (!this.googleDrive.isConfigured()) {
      throw new BadRequestException('Google Drive OAuth is not configured on the server');
    }
    const state = this.jwt.sign(
      // The company connecting Drive travels in the state: the callback has no session.
      { sub: user.id, cid: user.companyId, purpose: 'backup-google-connect' },
      { expiresIn: '15m', secret: this.oauthStateSecret() },
    );
    return { url: this.googleDrive.buildAuthUrl(state) };
  }

  async completeGoogleConnect(code: string, state: string) {
    let payload: { sub: string; cid?: string | null; purpose?: string };
    try {
      payload = this.jwt.verify<{ sub: string; cid?: string | null; purpose?: string }>(state, { secret: this.oauthStateSecret() });
    } catch {
      throw new BadRequestException('Invalid OAuth state');
    }
    if (payload.purpose !== 'backup-google-connect') {
      throw new BadRequestException('Invalid OAuth state');
    }
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub }, select: { id: true } });
    const companyId = payload.cid ?? null;
    if (!user || !companyId) throw new ForbiddenException('Organisation context is required');
    // Their role in that company (membership), not wherever else they work.
    const membership = await this.prisma.companyMembership.findUnique({ where: { userId_companyId: { userId: user.id, companyId } }, include: { role: true } });
    const role = membership?.status === 'ACTIVE' ? membership.role.name : null;
    if (role !== RoleName.OWNER && role !== RoleName.ADMIN) {
      throw new ForbiddenException('Only organisation admins can connect Google Drive');
    }
    await this.subscriptions.assertFeature(companyId, 'backups');

    const tokens = await this.googleDrive.exchangeCode(code);
    if (!tokens.refresh_token) {
      throw new BadRequestException('Google did not return a refresh token. Reconnect with consent.');
    }
    const profile = await this.googleDrive.getProfile(tokens.access_token);
    const folderId = await this.googleDrive.ensureFolder(
      tokens.access_token,
      `SoftdigitIMS Backups - ${companyId.slice(0, 8)}`,
    );

    await this.prisma.backupProviderCredential.upsert({
      where: {
        companyId_provider: { companyId, provider: BackupProvider.GOOGLE_DRIVE },
      },
      create: {
        companyId,
        provider: BackupProvider.GOOGLE_DRIVE,
        encryptedTokens: this.googleDrive.encryptTokens(tokens),
        accountEmail: profile.email ?? null,
        driveFolderId: folderId,
      },
      update: {
        encryptedTokens: this.googleDrive.encryptTokens(tokens),
        accountEmail: profile.email ?? null,
        driveFolderId: folderId,
      },
    });
    return { ok: true, email: profile.email ?? null };
  }

  async disconnectGoogle(user: RequestUser) {
    const companyId = await this.assertBackupAccess(user);
    await this.prisma.backupProviderCredential.deleteMany({
      where: { companyId, provider: BackupProvider.GOOGLE_DRIVE },
    });
    return { ok: true };
  }

  async listArtifacts(user: RequestUser) {
    const companyId = await this.assertBackupAccess(user);
    const rows = await this.prisma.backupArtifact.findMany({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((row) => ({
      id: row.id,
      fileName: row.fileName,
      fileSize: row.fileSize.toString(),
      sha256: row.sha256,
      provider: row.provider,
      schemaVersion: row.schemaVersion,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async createBackupJob(user: RequestUser, provider: BackupProvider = BackupProvider.MANUAL) {
    const companyId = await this.assertBackupAccess(user);
    // Backups to Google Drive are Plus only; downloading or emailing one is on every plan with backups.
    if (provider === BackupProvider.GOOGLE_DRIVE) await this.subscriptions.assertFeature(companyId, 'backup_automation');
    try { this.tenantBackup.assertEncryptionReady(); } catch { throw new BadRequestException('Backup encryption keys are not configured correctly'); }
    if (provider === BackupProvider.GOOGLE_DRIVE) {
      if (!this.googleDrive.isConfigured()) {
        const missing = this.googleDrive.missingConfigKeys();
        throw new BadRequestException(
          `Google Drive is not configured on the server${missing.length ? ` (missing ${missing.join(', ')})` : ''}`,
        );
      }
      const credential = await this.prisma.backupProviderCredential.findUnique({
        where: { companyId_provider: { companyId, provider: BackupProvider.GOOGLE_DRIVE } },
      });
      if (!credential) {
        throw new BadRequestException('Connect Google Drive before creating Drive backups');
      }
    } else if (provider === BackupProvider.EMAIL) {
      if (!this.mail.isConfigured()) {
        throw new BadRequestException('Email delivery is not configured (set SMTP env vars)');
      }
      if (!user.email?.trim()) {
        throw new BadRequestException('User email is required to send backups by email');
      }
    }
    const job = await this.prisma.backupJob.create({
      data: {
        companyId,
        provider,
        status: BackupJobStatus.PENDING,
        createdById: user.id,
      },
    });
    try {
      await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.CREATE, entityType: 'TENANT_BACKUP_REQUEST', entityId: job.id, newValues: { provider } });
      await this.backupQueue.add('tenant-backup', { backupJobId: job.id }, { jobId: job.id, attempts: 3, backoff: { type: 'exponential', delay: 5000 } });
    } catch {
      await this.prisma.backupJob.update({ where: { id: job.id }, data: { status: BackupJobStatus.FAILED, errorMessage: 'Backup queue unavailable' } });
      throw new BadRequestException('Backup queue unavailable; job was not started');
    }
    return { jobId: job.id };
  }

  async saveUploadedArtifact(user: RequestUser, file: Express.Multer.File) {
    const companyId = await this.assertBackupAccess(user);
    if (!file?.buffer?.length) throw new BadRequestException('Backup file is required');
    const payload = this.tenantBackup.parseBackupBuffer(file.buffer);
    if (payload.company?.id !== companyId) throw new ForbiddenException('Backup source does not match your organisation');
    const dir = this.backupDir();
    await fs.mkdir(dir, { recursive: true });
    const fileName = `manual-${companyId.slice(0, 8)}-${randomUUID()}.imsbackup`;
    const buffer = this.tenantBackup.serializeBackup(payload);
    const storagePath = await this.writeAccountedBackup(companyId, `tenant-${companyId}/${fileName}`, buffer);
    const artifact = await this.prisma.backupArtifact.create({
      data: {
        companyId,
        fileName,
        storagePath,
        fileSize: BigInt(buffer.length),
        sha256: sha256Hex(buffer),
        provider: BackupProvider.MANUAL,
        schemaVersion: payload.backupSchemaVersion,
      },
    });
    await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.CREATE, entityType: 'TENANT_BACKUP_UPLOAD', entityId: artifact.id });
    return { artifactId: artifact.id, fileName: artifact.fileName };
  }

  async getArtifactDownloadPath(user: RequestUser, artifactId: string) {
    const companyId = await this.assertBackupAccess(user);
    const artifact = await this.prisma.backupArtifact.findFirst({
      where: { id: artifactId, companyId },
    });
    if (!artifact) throw new NotFoundException('Backup artifact not found');
    await this.verifyArtifact(artifact);
    await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.EXPORT, entityType: 'TENANT_BACKUP_DOWNLOAD', entityId: artifact.id });
    return artifact;
  }

  async dryRunRestore(user: RequestUser, artifactId: string) {
    const companyId = await this.assertBackupAccess(user);
    const artifact = await this.prisma.backupArtifact.findFirst({
      where: { id: artifactId, companyId },
    });
    if (!artifact) throw new NotFoundException('Backup artifact not found');
    const buffer = await this.verifyArtifact(artifact);
    const payload = this.tenantBackup.parseBackupBuffer(buffer);
    if (payload.company?.id !== companyId) throw new ForbiddenException('Backup source does not match your organisation');
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: companyId } });
    const report = this.tenantBackup.buildDryRunReport(payload, company);
    report.canApply = false;
    report.warnings.push('Active tenant replacement is prohibited. An isolated recovery workflow is required.');
    const confirmationToken = randomBytes(24).toString('hex');
    const restoreJob = await this.prisma.restoreJob.create({
      data: {
        companyId,
        artifactId,
        mode: RestoreMode.TENANT_REPLACE,
        status: RestoreJobStatus.DRY_RUN_COMPLETED,
        dryRunReport: report,
        confirmationToken,
        createdById: user.id,
      },
    });
    return { restoreJobId: restoreJob.id, report, confirmationToken };
  }

  async applyRestore(user: RequestUser, restoreJobId: string, confirmationToken: string) {
    const companyId = await this.assertBackupAccess(user);
    const restoreJob = await this.prisma.restoreJob.findFirst({
      where: { id: restoreJobId, companyId },
      include: { artifact: true },
    });
    if (!restoreJob) throw new NotFoundException('Restore job not found');
    if (restoreJob.mode === RestoreMode.TENANT_REPLACE) throw new ConflictException('Active tenant replacement is prohibited; use a verified isolated recovery target');
    if (restoreJob.status !== RestoreJobStatus.DRY_RUN_COMPLETED) {
      throw new BadRequestException('Restore must be dry-run first');
    }
    if (restoreJob.confirmationToken !== confirmationToken) {
      throw new BadRequestException('Invalid restore confirmation token');
    }

    if ((restoreJob.dryRunReport as { canApply?: boolean } | null)?.canApply === false) {
      throw new BadRequestException('The dry-run found problems; this backup cannot be applied');
    }

    // Claim the job atomically: a second (double-clicked or concurrent) apply
    // finds it no longer DRY_RUN_COMPLETED and stops here.
    const claimed = await this.prisma.restoreJob.updateMany({
      where: { id: restoreJob.id, status: RestoreJobStatus.DRY_RUN_COMPLETED },
      data: { status: RestoreJobStatus.RUNNING, startedAt: new Date() },
    });
    if (claimed.count === 0) {
      throw new ConflictException('This restore is already running or finished');
    }

    const startedAt = Date.now();
    try {
      const buffer = await fs.readFile(restoreJob.artifact.storagePath);
      const payload = this.tenantBackup.parseBackupBuffer(buffer);
      const result = await this.tenantBackup.applyTenantReplace(companyId, payload, user.id);
      await this.prisma.restoreJob.update({
        where: { id: restoreJob.id },
        data: {
          status: RestoreJobStatus.COMPLETED,
          completedAt: new Date(),
          dryRunReport: {
            ...(restoreJob.dryRunReport as object),
            appliedRecordsProcessed: result.recordsProcessed,
          },
        },
      });
      await this.audit.logTenant(user, {
        action: AuditAction.UPDATE,
        entityType: 'COMPANY_BACKUP_RESTORE',
        entityId: restoreJob.id,
        newValues: { artifactId: restoreJob.artifactId, recordsProcessed: result.recordsProcessed },
      });
      this.logger.log(
        `Tenant restore completed company=${companyId} records=${result.recordsProcessed} durationMs=${Date.now() - startedAt}`,
      );
      return { ok: true, recordsProcessed: result.recordsProcessed };
    } catch (err) {
      this.logger.error(
        `Tenant restore failed company=${companyId} durationMs=${Date.now() - startedAt}: ${err instanceof Error ? err.message : err}`,
      );
      await this.prisma.restoreJob.update({
        where: { id: restoreJob.id },
        data: {
          status: RestoreJobStatus.FAILED,
          completedAt: new Date(),
          errorMessage: err instanceof Error ? err.message : 'Restore failed',
        },
      });
      throw err;
    }
  }

  async getAccessTokenForCompany(companyId: string) {
    const credential = await this.prisma.backupProviderCredential.findUnique({
      where: { companyId_provider: { companyId, provider: BackupProvider.GOOGLE_DRIVE } },
    });
    if (!credential) return null;
    let tokens = this.googleDrive.decryptTokens(credential.encryptedTokens);
    if (!tokens.refresh_token) return tokens.access_token;
    if (!tokens.expiry_date || tokens.expiry_date < Date.now() + 60_000) {
      tokens = await this.googleDrive.refreshAccessToken(tokens.refresh_token);
      await this.prisma.backupProviderCredential.update({
        where: { id: credential.id },
        data: { encryptedTokens: this.googleDrive.encryptTokens(tokens) },
      });
    }
    return tokens.access_token;
  }

  async persistBackupArtifact(args: {
    companyId: string;
    backupJobId: string;
    provider: BackupProvider;
    buffer: Buffer;
    fileName: string;
    driveFileId?: string;
  }) {
    if (path.basename(args.fileName) !== args.fileName || !isEncryptedBackup(args.buffer)) throw new BadRequestException('Backup artifacts must use safe filenames and authenticated encryption');
    const existing = await this.prisma.backupArtifact.findFirst({ where: { companyId: args.companyId, backupJobId: args.backupJobId } });
    if (existing) { await this.verifyArtifact(existing); return existing; }
    const dir = this.backupDir();
    await fs.mkdir(dir, { recursive: true });
    const storagePath = await this.writeAccountedBackup(args.companyId, `tenant-${args.companyId}/${args.fileName}`, args.buffer);
    return this.prisma.backupArtifact.create({
      data: {
        companyId: args.companyId,
        backupJobId: args.backupJobId,
        fileName: args.fileName,
        storagePath,
        fileSize: BigInt(args.buffer.length),
        sha256: sha256Hex(args.buffer),
        provider: args.provider,
        driveFileId: args.driveFileId ?? null,
        schemaVersion: BACKUP_SCHEMA_VERSION,
      },
    });
  }

  async existingJobArtifact(companyId: string, backupJobId: string) {
    const artifact = await this.prisma.backupArtifact.findFirst({ where: { companyId, backupJobId } });
    return artifact ? { artifact, buffer: await this.verifyArtifact(artifact) } : null;
  }

  async getBackupJob(user: RequestUser, jobId: string) {
    const companyId = await this.assertBackupAccess(user);
    const job = await this.prisma.backupJob.findFirst({
      where: { id: jobId, companyId },
      select: {
        id: true,
        status: true,
        provider: true,
        errorMessage: true,
        completedAt: true,
        createdAt: true,
      },
    });
    if (!job) throw new NotFoundException('Backup job not found');
    return job;
  }

  private async verifyArtifact(artifact: { storagePath: string; sha256: string }) {
    const root = await fs.realpath(this.backupDir());
    const resolved = await fs.realpath(artifact.storagePath);
    const relative = path.relative(root, resolved);
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw new ForbiddenException('Backup artifact is outside approved storage');
    const stat = await fs.stat(resolved);
    if (!stat.isFile() || stat.size > 100 * 1024 * 1024) throw new BadRequestException('Backup artifact is invalid or exceeds the limit');
    const buffer = await fs.readFile(resolved);
    if (sha256Hex(buffer) !== artifact.sha256) throw new BadRequestException('Backup checksum verification failed');
    // Legacy plaintext artifacts are never exposed as secure backups. Import
    // through upload converts a validated tenant-owned legacy file to encryption.
    if (!isEncryptedBackup(buffer)) throw new BadRequestException('Legacy backup requires secure re-import before use');
    this.tenantBackup.parseBackupBuffer(buffer); // GCM authentication before use
    return buffer;
  }

  googleRedirectSuccessUrl() {
    const web = this.config.get<string>('PUBLIC_WEB_URL') ?? this.config.get<string>('WEB_ORIGIN') ?? '';
    const base = web.split(',')[0]?.trim() || 'http://localhost:5173';
    return `${base.replace(/\/$/, '')}/settings?tab=backups&drive=connected`;
  }

  // ---- Scheduled backups (B1.3) ----

  async getSchedule(companyId: string): Promise<BackupSchedule> {
    const rows = await this.prisma.companySetting.findMany({
      where: { companyId, key: { in: [BACKUP_FREQUENCY_KEY, BACKUP_KEEP_KEY] } },
      select: { key: true, value: true },
    });
    return backupScheduleFrom(rows);
  }

  async updateSchedule(user: RequestUser, schedule: BackupSchedule): Promise<BackupSchedule> {
    const companyId = await this.assertBackupAccess(user);
    // Scheduling is Plus only; switching a schedule off is always allowed.
    if (schedule.frequency !== 'off') await this.subscriptions.assertFeature(companyId, 'backup_automation');
    if (schedule.frequency !== 'off') {
      try {
        this.tenantBackup.assertEncryptionReady();
      } catch {
        throw new BadRequestException('Backup encryption keys are not configured correctly, so backups cannot be scheduled');
      }
    }
    const before = await this.getSchedule(companyId);
    for (const [key, value] of [
      [BACKUP_FREQUENCY_KEY, schedule.frequency],
      [BACKUP_KEEP_KEY, String(schedule.keep)],
    ] as const) {
      await this.prisma.companySetting.upsert({
        where: { companyId_key: { companyId, key } },
        create: { companyId, key, value },
        update: { value },
      });
    }
    await this.audit.logRequired({
      companyId,
      userId: user.id,
      action: AuditAction.UPDATE,
      entityType: 'TENANT_BACKUP_SCHEDULE',
      entityId: companyId,
      oldValues: before,
      newValues: schedule,
    });
    return this.getSchedule(companyId);
  }

  /**
   * Starts this company's scheduled backup when one is due (run as the company by
   * the hourly sweep). Returns the job id, or null when nothing was started.
   */
  async startScheduledBackupIfDue(companyId: string, now = new Date()): Promise<string | null> {
    if (!this.featureEnabled()) return null;
    const schedule = await this.getSchedule(companyId);
    if (schedule.frequency === 'off') return null;
    const last = await this.prisma.backupJob.findFirst({
      where: { companyId, createdById: null },
      orderBy: { createdAt: 'desc' },
      select: { status: true, createdAt: true },
    });
    if (last && (last.status === BackupJobStatus.PENDING || last.status === BackupJobStatus.RUNNING)) return null;
    if (!backupDue(schedule.frequency, last?.createdAt ?? null, now)) return null;
    try {
      await this.subscriptions.assertFeature(companyId, 'backups');
      // A schedule saved on Plus stops running after a move to a lower plan.
      await this.subscriptions.assertFeature(companyId, 'backup_automation');
      this.tenantBackup.assertEncryptionReady();
    } catch (err) {
      this.logger.warn(`Scheduled backup skipped for company ${companyId}: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
    const job = await this.prisma.backupJob.create({
      data: { companyId, provider: BackupProvider.MANUAL, status: BackupJobStatus.PENDING, createdById: null },
    });
    await this.audit.logRequired({ companyId, userId: null, action: AuditAction.CREATE, entityType: 'TENANT_BACKUP_REQUEST', entityId: job.id, newValues: { provider: BackupProvider.MANUAL, scheduled: schedule.frequency } });
    await this.backupQueue.add('tenant-backup', { backupJobId: job.id }, { jobId: job.id, attempts: 3, backoff: { type: 'exponential', delay: 5000 } });
    return job.id;
  }

  /**
   * Keeps the newest `keep` scheduled backups and deletes older ones (file and row).
   * Backups taken by hand, and any a restore was prepared from, are never deleted.
   */
  async pruneScheduledBackups(companyId: string): Promise<number> {
    const { keep } = await this.getSchedule(companyId);
    const scheduled = await this.prisma.backupArtifact.findMany({
      where: { companyId, backupJob: { createdById: null }, restoreJobs: { none: {} } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, storagePath: true, fileName: true },
    });
    let removed = 0;
    for (const artifact of backupsToPrune(scheduled, keep)) {
      const unlink = async () => {
        try {
          await fs.unlink(artifact.storagePath);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
      };
      try {
        if (this.storageAccounting) {
          await this.storageAccounting.remove(companyId, TenantStorageService.localKind('backups', this.backupDir()), `tenant-${companyId}/${artifact.fileName}`, unlink);
        } else {
          await unlink();
        }
        await this.prisma.backupArtifact.delete({ where: { id: artifact.id } });
        removed++;
      } catch (err) {
        this.logger.warn(`Could not delete old scheduled backup ${artifact.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return removed;
  }

  async recordBackupOutcome(companyId: string, userId: string | null, jobId: string, outcome: 'completed' | 'failed') {
    await this.audit.logRequired({ companyId, userId, action: AuditAction.CREATE, entityType: 'TENANT_BACKUP_OUTCOME', entityId: jobId, newValues: { outcome } });
  }

  googleRedirectErrorUrl() {
    const web = this.config.get<string>('PUBLIC_WEB_URL') ?? this.config.get<string>('WEB_ORIGIN') ?? '';
    const base = web.split(',')[0]?.trim() || 'http://localhost:5173';
    return `${base.replace(/\/$/, '')}/settings?tab=backups&drive=error`;
  }
}
