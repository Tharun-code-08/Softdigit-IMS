import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { BackupJobStatus, BackupProvider } from '@prisma/client';
import { Job } from 'bullmq';
import { JobFailureService } from '../../common/queues/job-failure.service';
import { MetricsService } from '../../common/observability/metrics.service';
import { PrismaService } from '../../prisma/prisma.service';
import { BackupService } from './backup.service';
import { GoogleDriveService } from './google-drive.service';
import { TenantBackupService } from './tenant-backup.service';
import { MailService } from '../../common/mail/mail.service';
import { ConfigService } from '@nestjs/config';
import {
  backupDeliveryHtml,
  backupDeliverySubject,
  backupDeliveryText,
} from '../../common/mail/backup-delivery.template';
import { runJobAsCompany } from '../../common/tenant/job-tenant';
import { TenantContext } from '../../common/tenant/tenant-context';
import { WorkspaceNoticesService, formatNoticeTime } from '../email-senders/workspace-notices.service';

type BackupJobPayload = { backupJobId: string };

@Processor('backups')
export class BackupProcessor extends WorkerHost {
  private readonly logger = new Logger(BackupProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantBackup: TenantBackupService,
    private readonly backupService: BackupService,
    private readonly googleDrive: GoogleDriveService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
    private readonly failures: JobFailureService,
    private readonly metrics: MetricsService,
    private readonly notices: WorkspaceNoticesService,
  ) {
    super();
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job<BackupJobPayload>) {
    const durationSec = (Date.now() - (job.processedOn ?? Date.now())) / 1000;
    this.metrics.bullJobDuration.labels('backups', String(job.name), 'completed').observe(Math.max(0, durationSec));
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<BackupJobPayload>, err: Error) {
    const durationSec = (Date.now() - (job.processedOn ?? Date.now())) / 1000;
    this.metrics.bullJobDuration.labels('backups', String(job.name), 'failed').observe(Math.max(0, durationSec));
    // Backup jobs carry only the backup job id; its company is on that row.
    const owner = await TenantContext.runWithSystemAccess(() =>
      this.prisma.backupJob.findUnique({ where: { id: job.data.backupJobId }, select: { companyId: true, createdById: true } }),
    ).catch(() => null);
    await this.failures.record(job, err, owner?.companyId ?? null);
    // The workspace is told once, when the last attempt has failed. The mail carries no cause.
    if (owner?.companyId && job.attemptsMade >= (job.opts?.attempts ?? 1)) {
      await this.notices.notify(owner.companyId, { type: 'backup_failed', scheduled: !owner.createdById, at: formatNoticeTime(new Date()) });
    }
  }

  /**
   * Runs as the company being backed up (#239), so the export can only ever
   * contain that company's rows, whatever a query's own filter says.
   */
  process(job: Job<BackupJobPayload>) {
    return runJobAsCompany(
      'backup',
      async () =>
        (await this.prisma.backupJob.findUnique({ where: { id: job.data.backupJobId }, select: { companyId: true } }))
          ?.companyId,
      () => this.handle(job),
      this.logger,
    );
  }

  private async handle(job: Job<BackupJobPayload>) {
    const backupJob = await this.prisma.backupJob.findUnique({ where: { id: job.data.backupJobId } });
    if (!backupJob) throw new Error('Backup job not found');
    if (backupJob.status === BackupJobStatus.COMPLETED) return { ok: true, alreadyCompleted: true };

    await this.prisma.backupJob.update({
      where: { id: backupJob.id },
      data: { status: BackupJobStatus.RUNNING, startedAt: new Date() },
    });

    try {
      const existing = await this.backupService.existingJobArtifact(backupJob.companyId, backupJob.id);
      const buffer = existing?.buffer ?? this.tenantBackup.serializeBackup(await this.tenantBackup.exportCompany(backupJob.companyId));
      const fileName = `tenant-${backupJob.companyId.slice(0, 8)}-${backupJob.id}.imsbackup`;
      const artifact = await this.backupService.persistBackupArtifact({ companyId: backupJob.companyId, backupJobId: backupJob.id, provider: backupJob.provider, buffer, fileName });
      let driveFileId: string | undefined;

      if (backupJob.provider === BackupProvider.GOOGLE_DRIVE) {
        const accessToken = await this.backupService.getAccessTokenForCompany(backupJob.companyId);
        const credential = await this.prisma.backupProviderCredential.findUnique({
          where: {
            companyId_provider: { companyId: backupJob.companyId, provider: BackupProvider.GOOGLE_DRIVE },
          },
        });
        if (!accessToken || !credential?.driveFolderId) throw new Error('Google Drive credentials unavailable; backup delivery was not completed');
        if (accessToken && credential?.driveFolderId) {
          const uploaded = await this.googleDrive.uploadFile({
            accessToken,
            folderId: credential.driveFolderId,
            fileName,
            mimeType: 'application/octet-stream',
            buffer,
          });
          driveFileId = uploaded.id;
        }
      }

      if (driveFileId) await this.prisma.backupArtifact.update({ where: { id: artifact.id }, data: { driveFileId } });

      if (backupJob.provider === BackupProvider.EMAIL) {
        if (!this.mail.isConfigured()) {
          throw new Error('Email delivery is not configured (missing SMTP env)');
        }
        const recipient =
          (backupJob.createdById
            ? (
                await this.prisma.user.findUnique({
                  where: { id: backupJob.createdById },
                  select: { email: true },
                })
              )?.email
            : null) || this.config.get<string>('ADMIN_NOTIFICATION_EMAIL');
        if (!recipient) {
          throw new Error('No email recipient for backup delivery (user email and ADMIN_NOTIFICATION_EMAIL missing)');
        }
        const company = await this.prisma.company.findUnique({
          where: { id: backupJob.companyId },
          select: { companyCode: true },
        });
        const maxBytes = 20 * 1024 * 1024;
        if (buffer.length > maxBytes) {
          throw new Error('Backup file too large to email (limit 20MB)');
        }
        const approxSizeKb = Math.max(1, Math.round(buffer.length / 1024));
        // A backup holds the workspace's data: it goes to its recipient only (sensitive), as platform mail.
        await this.mail.sendPlatformMail({ template: 'backup_delivery',
          sensitive: true,
          to: recipient,
          subject: backupDeliverySubject({
            companyCode: company?.companyCode ?? null,
            fileName,
            approxSizeKb,
          }),
          text: backupDeliveryText({
            companyCode: company?.companyCode ?? null,
            fileName,
            approxSizeKb,
          }),
          html: backupDeliveryHtml({
            companyCode: company?.companyCode ?? null,
            fileName,
            approxSizeKb,
          }),
          fromName: 'SoftdigitIMS Backups',
          attachments: [{ filename: fileName, content: buffer, contentType: 'application/octet-stream' }],
        });
      }

      await this.backupService.recordBackupOutcome(backupJob.companyId, backupJob.createdById, backupJob.id, 'completed');
      await this.prisma.backupJob.update({
        where: { id: backupJob.id },
        data: { status: BackupJobStatus.COMPLETED, completedAt: new Date() },
      });
      // A scheduled backup (no creator) keeps only the newest copies the schedule asks for.
      if (!backupJob.createdById) await this.backupService.pruneScheduledBackups(backupJob.companyId);
      return { ok: true, fileName, driveFileId: driveFileId ?? null };
    } catch (err) {
      await this.prisma.backupJob.update({
        where: { id: backupJob.id },
        data: {
          status: BackupJobStatus.FAILED,
          completedAt: new Date(),
          errorMessage: err instanceof Error ? err.message : 'Backup failed',
        },
      });
      await this.backupService.recordBackupOutcome(backupJob.companyId, backupJob.createdById, backupJob.id, 'failed');
      throw err;
    }
  }
}
