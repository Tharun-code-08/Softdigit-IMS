import { TenantContext } from '../tenant/tenant-context';
import { cutoff, jobReferences, retentionConfig } from './data-retention';
import { DataRetentionService } from './data-retention.service';

const cfg = (values: Record<string, unknown>) => ({ get: (key: string) => values[key] });

describe('data retention (release 9 follow-up)', () => {
  describe('retentionConfig', () => {
    it('keeps job failures 30 days and audit logs forever by default', () => {
      expect(retentionConfig(cfg({}))).toEqual({ jobFailureDays: 30, auditLogDays: null, emailBodyDays: 90, emailLogDays: 400, systemEmailDays: 180 });
    });

    it('clamps job failure days to 7..3650', () => {
      expect(retentionConfig(cfg({ JOB_FAILURE_RETENTION_DAYS: '1' })).jobFailureDays).toBe(7);
      expect(retentionConfig(cfg({ JOB_FAILURE_RETENTION_DAYS: 90 })).jobFailureDays).toBe(90);
      expect(retentionConfig(cfg({ JOB_FAILURE_RETENTION_DAYS: '99999' })).jobFailureDays).toBe(3650);
      expect(retentionConfig(cfg({ JOB_FAILURE_RETENTION_DAYS: 'soon' })).jobFailureDays).toBe(30);
    });

    it('never deletes audit logs from a value under a year (a typo keeps everything)', () => {
      expect(retentionConfig(cfg({ AUDIT_LOG_RETENTION_DAYS: '30' })).auditLogDays).toBeNull();
      expect(retentionConfig(cfg({ AUDIT_LOG_RETENTION_DAYS: '364' })).auditLogDays).toBeNull();
      expect(retentionConfig(cfg({ AUDIT_LOG_RETENTION_DAYS: '' })).auditLogDays).toBeNull();
      expect(retentionConfig(cfg({ AUDIT_LOG_RETENTION_DAYS: '2555' })).auditLogDays).toBe(2555);
      expect(retentionConfig(cfg({ AUDIT_LOG_RETENTION_DAYS: '50000' })).auditLogDays).toBe(3650);
    });
  });

  describe('email log retention settings', () => {
    it('clamps each period, and never keeps a row for less time than its text', () => {
      expect(retentionConfig(cfg({ EMAIL_BODY_RETENTION_DAYS: '5' })).emailBodyDays).toBe(30);
      expect(retentionConfig(cfg({ EMAIL_LOG_RETENTION_DAYS: '10' })).emailLogDays).toBe(90);
      expect(retentionConfig(cfg({ SYSTEM_EMAIL_RETENTION_DAYS: '1' })).systemEmailDays).toBe(30);
      // A body kept longer than the row would be: the row follows it.
      expect(retentionConfig(cfg({ EMAIL_BODY_RETENTION_DAYS: '500', EMAIL_LOG_RETENTION_DAYS: '200' }))).toMatchObject({ emailBodyDays: 500, emailLogDays: 500 });
      expect(retentionConfig(cfg({ EMAIL_BODY_RETENTION_DAYS: 'soon' })).emailBodyDays).toBe(90);
    });
  });

  it('cutoff is that many days before now', () => {
    expect(cutoff(new Date('2026-12-31T00:00:00Z'), 30).toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });

  describe('jobReferences', () => {
    it('keeps ids and correlation ids, drops everything else', () => {
      expect(
        jobReferences({
          companyId: 'c-1',
          conversation_id: 'v-1',
          correlationId: 'corr',
          requestId: 'req',
          body: 'Customer wrote: my card is 4111 1111 1111 1111',
          email: 'someone@example.com',
          fileBase64: 'AAAA',
          userIds: ['u-1'],
          nested: { companyId: 'c-2' },
        }),
      ).toEqual({ companyId: 'c-1', conversation_id: 'v-1', correlationId: 'corr', requestId: 'req' });
    });

    it('drops long values even under an id key, and returns undefined when nothing is left', () => {
      expect(jobReferences({ messageId: 'x'.repeat(101) })).toBeUndefined();
      expect(jobReferences({ text: 'hello' })).toBeUndefined();
      expect(jobReferences('raw string')).toBeUndefined();
      expect(jobReferences(['a'])).toBeUndefined();
      expect(jobReferences(null)).toBeUndefined();
    });
  });

  describe('DataRetentionService', () => {
    const now = new Date('2026-12-31T00:00:00Z');
    const make = (values: Record<string, unknown> = {}) => {
      const prisma = {
        jobFailure: { deleteMany: jest.fn().mockResolvedValue({ count: 3 }) },
        auditLog: { deleteMany: jest.fn().mockResolvedValue({ count: 5 }) },
        documentEmailOutbox: { updateMany: jest.fn().mockResolvedValue({ count: 7 }), deleteMany: jest.fn().mockResolvedValue({ count: 2 }) },
        systemEmailMessage: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), deleteMany: jest.fn().mockResolvedValue({ count: 4 }) },
      };
      return { prisma, service: new DataRetentionService(prisma as never, cfg(values) as never) };
    };
    beforeEach(() => jest.spyOn(TenantContext, 'runWithSystemAccess').mockImplementation(((fn: () => unknown) => fn()) as never));
    afterEach(() => jest.restoreAllMocks());

    it('deletes old job failures and leaves audit logs alone by default', async () => {
      const { prisma, service } = make();
      expect(await service.runIfDue(now)).toEqual({ jobFailures: 3, auditLogs: null, email: { bodiesCleared: 7, rowsDeleted: 2, systemBodiesCleared: 1, systemDeleted: 4 } });
      expect(prisma.jobFailure.deleteMany).toHaveBeenCalledWith({ where: { failedAt: { lt: cutoff(now, 30) } } });
      expect(prisma.auditLog.deleteMany).not.toHaveBeenCalled();
    });

    it('deletes audit logs past the configured period', async () => {
      const { prisma, service } = make({ AUDIT_LOG_RETENTION_DAYS: '400' });
      expect(await service.runIfDue(now)).toMatchObject({ jobFailures: 3, auditLogs: 5 });
      expect(prisma.auditLog.deleteMany).toHaveBeenCalledWith({ where: { createdAt: { lt: cutoff(now, 400) } } });
    });

    it('clears the text of old finished emails, then deletes their rows, and never touches one still being sent', async () => {
      const { prisma, service } = make();
      await service.runIfDue(now);
      const clear = prisma.documentEmailOutbox.updateMany.mock.calls[0][0];
      expect(clear.where.status.in).toEqual(['SENT', 'DELIVERED', 'FAILED', 'BOUNCED', 'COMPLAINED']);
      expect(clear.where.createdAt).toEqual({ lt: cutoff(now, 90) });
      expect(clear.data).toEqual({ bodyHtml: null, bodyText: null, payloadJson: {} });
      // Document mail has no body columns: its text is in the payload, which is cleared too.
      expect(clear.where.OR).toContainEqual({ NOT: { payloadJson: { equals: {} } } });
      const drop = prisma.documentEmailOutbox.deleteMany.mock.calls[0][0];
      expect(drop.where.status.in).not.toContain('PENDING_SEND');
      expect(drop.where.status.in).not.toContain('PENDING_PDF');
      expect(drop.where.createdAt).toEqual({ lt: cutoff(now, 400) });
      expect(prisma.systemEmailMessage.deleteMany).toHaveBeenCalledWith({ where: { createdAt: { lt: cutoff(now, 180) } } });
    });

    it("clears the text of a workspace's mail in the system log at the business-email age, and only that kind", async () => {
      const { prisma, service } = make();
      await service.runIfDue(now);
      expect(prisma.systemEmailMessage.updateMany).toHaveBeenCalledWith({
        where: { kind: 'business', createdAt: { lt: cutoff(now, 90) }, bodyHtml: { not: null } },
        data: { bodyHtml: null },
      });
    });

    it('still deletes job failures when the email retention fails', async () => {
      const { prisma, service } = make();
      prisma.documentEmailOutbox.updateMany.mockRejectedValue(new Error('locked'));
      expect(await service.runIfDue(now)).toEqual({ jobFailures: 3, auditLogs: null, email: null });
    });

    it('runs at most every 6 hours unless forced', async () => {
      const { prisma, service } = make();
      await service.runIfDue(now);
      expect(await service.runIfDue(new Date(now.getTime() + 3_600_000))).toBeNull();
      await service.runIfDue(new Date(now.getTime() + 3_600_000), true);
      await service.runIfDue(new Date(now.getTime() + 8 * 3_600_000));
      expect(prisma.jobFailure.deleteMany).toHaveBeenCalledTimes(3);
    });

    it('never throws when the database fails', async () => {
      const { prisma, service } = make();
      prisma.jobFailure.deleteMany.mockRejectedValue(new Error('db down'));
      await expect(service.runIfDue(now)).resolves.toBeNull();
    });
  });
});
