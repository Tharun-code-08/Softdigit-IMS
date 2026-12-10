import { BackupJobStatus } from '@prisma/client';
import { backupKeyProblem, envValidationSchema } from '../../config/env.validation';
import { backupDue, backupScheduleFrom, backupsToPrune } from './backup-schedule';
import { BackupScheduleProcessor } from './backup-schedule.jobs';
import { BackupService } from './backup.service';

// B1.3: scheduled tenant backups and the production key-ring check.

describe('backup schedule rules', () => {
  it('is off with a week of copies by default, and ignores bad values', () => {
    expect(backupScheduleFrom([])).toEqual({ frequency: 'off', keep: 7 });
    expect(backupScheduleFrom([{ key: 'backup.frequency', value: 'daily' }, { key: 'backup.keep', value: '14' }])).toEqual({ frequency: 'daily', keep: 14 });
    expect(backupScheduleFrom([{ key: 'backup.frequency', value: 'hourly' }, { key: 'backup.keep', value: '0' }])).toEqual({ frequency: 'off', keep: 7 });
  });

  it('is due daily after 23 hours and weekly after almost 7 days', () => {
    const now = new Date('2026-11-17T02:20:00Z');
    const ago = (h: number) => new Date(now.getTime() - h * 3600_000);
    expect(backupDue('off', null, now)).toBe(false);
    expect(backupDue('daily', null, now)).toBe(true);
    expect(backupDue('daily', ago(22), now)).toBe(false);
    expect(backupDue('daily', ago(23), now)).toBe(true);
    expect(backupDue('weekly', ago(24 * 6), now)).toBe(false);
    expect(backupDue('weekly', ago(24 * 7 - 1), now)).toBe(true);
  });

  it('prunes everything beyond the newest copies, always keeping one', () => {
    expect(backupsToPrune(['a', 'b', 'c', 'd'], 2)).toEqual(['c', 'd']);
    expect(backupsToPrune(['a', 'b'], 0)).toEqual(['b']);
  });
});

describe('production backup key check', () => {
  const key = 'A'.repeat(43) + '=';
  it('requires a usable key ring in production only', () => {
    expect(backupKeyProblem({ NODE_ENV: 'development' })).toBeNull();
    expect(backupKeyProblem({ NODE_ENV: 'production', BACKUP_FEATURE_ENABLED: false })).toBeNull();
    expect(backupKeyProblem({ NODE_ENV: 'production', BACKUP_FEATURE_ENABLED: true })).toMatch(/BACKUP_ENCRYPTION_KEYS/);
    expect(backupKeyProblem({ NODE_ENV: 'production', BACKUP_ENCRYPTION_KEYS: 'nope', BACKUP_ENCRYPTION_ACTIVE_KEY: 'v1' })).toMatch(/JSON object/);
    expect(backupKeyProblem({ NODE_ENV: 'production', BACKUP_ENCRYPTION_KEYS: JSON.stringify({ v1: 'short' }), BACKUP_ENCRYPTION_ACTIVE_KEY: 'v1' })).toMatch(/256-bit/);
    expect(backupKeyProblem({ NODE_ENV: 'production', BACKUP_ENCRYPTION_KEYS: JSON.stringify({ v1: key }), BACKUP_ENCRYPTION_ACTIVE_KEY: 'v2' })).toMatch(/256-bit/);
    expect(backupKeyProblem({ NODE_ENV: 'production', BACKUP_ENCRYPTION_KEYS: JSON.stringify({ v1: key }), BACKUP_ENCRYPTION_ACTIVE_KEY: 'v1' })).toBeNull();
  });

  it('stops the app from starting in production without the keys', () => {
    const base = {
      DATABASE_URL: 'postgres://x',
      JWT_SECRET: 'jwt-Qx7vR2mL9pT4wZ8kN3bF6hJ1cY5dS0aE',
      REFRESH_SECRET: 'refresh-Lm4Tq8Wz2Xc6Vb0Nn9Kj3Hg7Fd5Sa1Pe',
      PUBLIC_WEB_URL: 'https://app.example.com',
      MAIL_TRANSPORT: 'ses',
      MAIL_FROM: 'no-reply@example.com',
    };
    expect(envValidationSchema.validate({ ...base, NODE_ENV: 'production' }, { allowUnknown: true }).error?.message).toMatch(/BACKUP_ENCRYPTION_KEYS/);
    expect(envValidationSchema.validate({ ...base, NODE_ENV: 'production', BACKUP_FEATURE_ENABLED: 'false' }, { allowUnknown: true }).error).toBeUndefined();
    expect(envValidationSchema.validate({ ...base, NODE_ENV: 'development' }, { allowUnknown: true }).error).toBeUndefined();
  });
});

function service(prisma: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const svc = Object.create(BackupService.prototype) as BackupService;
  Object.assign(svc as unknown as Record<string, unknown>, {
    prisma,
    config: { get: (_k: string, d?: string) => d },
    logger: { warn: jest.fn(), log: jest.fn() },
    subscriptions: { assertFeature: jest.fn().mockResolvedValue(undefined), assertFeatureWhileEnded: jest.fn().mockResolvedValue(undefined) },
    tenantBackup: { assertEncryptionReady: jest.fn() },
    audit: { logRequired: jest.fn() },
    backupQueue: { add: jest.fn() },
    ...extra,
  });
  return svc;
}

describe('startScheduledBackupIfDue', () => {
  const settings = (frequency: string) => ({ findMany: jest.fn().mockResolvedValue([{ key: 'backup.frequency', value: frequency }]) });

  it('starts a backup with no creator when one is due', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'job-1' });
    const add = jest.fn();
    const svc = service(
      { companySetting: settings('daily'), backupJob: { findFirst: jest.fn().mockResolvedValue({ status: BackupJobStatus.COMPLETED, createdAt: new Date(Date.now() - 30 * 3600_000) }), create } },
      { backupQueue: { add } },
    );
    await expect(svc.startScheduledBackupIfDue('co-1')).resolves.toBe('job-1');
    expect(create.mock.calls[0][0].data).toMatchObject({ companyId: 'co-1', createdById: null });
    expect(add).toHaveBeenCalledWith('tenant-backup', { backupJobId: 'job-1' }, expect.objectContaining({ jobId: 'job-1' }));
  });

  it('waits while one is running, before it is due, and when the schedule is off', async () => {
    const create = jest.fn();
    const running = service({ companySetting: settings('daily'), backupJob: { findFirst: jest.fn().mockResolvedValue({ status: BackupJobStatus.RUNNING, createdAt: new Date(0) }), create } });
    const recent = service({ companySetting: settings('weekly'), backupJob: { findFirst: jest.fn().mockResolvedValue({ status: BackupJobStatus.COMPLETED, createdAt: new Date() }), create } });
    const off = service({ companySetting: settings('off'), backupJob: { findFirst: jest.fn(), create } });
    await expect(running.startScheduledBackupIfDue('co-1')).resolves.toBeNull();
    await expect(recent.startScheduledBackupIfDue('co-1')).resolves.toBeNull();
    await expect(off.startScheduledBackupIfDue('co-1')).resolves.toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it('skips a company whose plan has no backups', async () => {
    const create = jest.fn();
    const svc = service(
      { companySetting: settings('daily'), backupJob: { findFirst: jest.fn().mockResolvedValue(null), create } },
      { subscriptions: { assertFeature: jest.fn().mockRejectedValue(new Error('Plan has no backups')) } },
    );
    await expect(svc.startScheduledBackupIfDue('co-1')).resolves.toBeNull();
    expect(create).not.toHaveBeenCalled();
  });
});

describe('pruneScheduledBackups', () => {
  it('deletes scheduled copies beyond the ones to keep, never hand-made or restored ones', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: 'a3', storagePath: '/nowhere/a3', fileName: 'a3' },
      { id: 'a2', storagePath: '/nowhere/a2', fileName: 'a2' },
      { id: 'a1', storagePath: '/nowhere/a1', fileName: 'a1' },
    ]);
    const del = jest.fn();
    const svc = service({
      companySetting: { findMany: jest.fn().mockResolvedValue([{ key: 'backup.keep', value: '2' }]) },
      backupArtifact: { findMany, delete: del },
    });
    await expect(svc.pruneScheduledBackups('co-1')).resolves.toBe(1);
    expect(findMany.mock.calls[0][0].where).toEqual({ companyId: 'co-1', backupJob: { createdById: null }, restoreJobs: { none: {} } });
    expect(del).toHaveBeenCalledWith({ where: { id: 'a1' } });
  });
});

describe('scheduled backups sweep', () => {
  it('checks each company that has a schedule', async () => {
    const start = jest.fn().mockResolvedValueOnce('job-1').mockResolvedValueOnce(null);
    const prisma = { companySetting: { findMany: jest.fn().mockResolvedValue([{ companyId: 'co-1' }, { companyId: 'co-2' }]) } };
    const sweep = new BackupScheduleProcessor(prisma as never, { startScheduledBackupIfDue: start } as never);
    await expect(sweep.sweep()).resolves.toEqual({ companies: 2, started: 1 });
    expect(start).toHaveBeenCalledWith('co-1', expect.any(Date));
  });
});
