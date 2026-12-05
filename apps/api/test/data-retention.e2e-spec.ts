import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction } from '@prisma/client';
import { randomUUID } from 'crypto';
import request = require('supertest');
import type { Job } from 'bullmq';
import { JobFailureService } from '../src/common/queues/job-failure.service';
import { DataRetentionService } from '../src/common/retention/data-retention.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

/**
 * Release 9 follow-ups from release 8's open items: a 429 is stored as a security event (with no request content),
 * a recorded job failure keeps references only, and retention deletes old job failures, and tenant audit logs only
 * when a period is configured. This app runs with a real (low) rate limit, unlike the other e2e suites.
 */
describe('Rate-limit events and data retention (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let auditDays: string | undefined;
  jest.setTimeout(120_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp({ throttler: { throttlers: [{ name: 'global', ttl: 60_000, limit: 2 }] } });
    prisma = app.get(PrismaService);
    const config = app.get(ConfigService);
    const get = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) => {
      if (key === 'AUDIT_LOG_RETENTION_DAYS') return auditDays;
      return (get as (k: string, ...r: unknown[]) => unknown)(key, ...rest);
    }) as typeof config.get);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  it('records a refused (429) request as a rate_limited security event, without the body or query', async () => {
    if (!E2E_DB_ENABLED) return;
    const since = new Date();
    const password = `Pw-${randomUUID()}`;
    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const res = await request(app.getHttpServer()).post('/api/v1/auth/login?token=query-secret').send({ email: 'nobody@e2e.local', password });
      statuses.push(res.status);
    }
    expect(statuses).toContain(429);
    await new Promise((r) => setTimeout(r, 300));
    const events = await asSystem(() => prisma.platformSecurityEvent.findMany({ where: { kind: 'rate_limited', occurredAt: { gte: since } } }));
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0]).toMatchObject({ path: '/api/v1/auth/login', detail: '2 per 60s', userId: null });
    expect(JSON.stringify(events)).not.toContain(password);
    expect(JSON.stringify(events)).not.toContain('query-secret');
    expect(JSON.stringify(events)).not.toContain('nobody@e2e.local');
  });

  it('keeps references only from a failed job, and deletes old failures and, only when configured, old audit logs', async () => {
    if (!E2E_DB_ENABLED) return;
    const jobId = `ret-${randomUUID()}`;
    const job = {
      id: jobId,
      name: 'send-email',
      queueName: 'e2e-retention',
      attemptsMade: 1,
      opts: { attempts: 1 },
      data: { companyId: randomUUID(), correlationId: 'corr-1', html: '<p>Your OTP is 482913</p>', to: 'customer@example.com' },
    } as unknown as Job;
    await app.get(JobFailureService).record(job, new Error('SMTP refused'));
    const recorded = await asSystem(() => prisma.jobFailure.findFirstOrThrow({ where: { jobId } }));
    expect(recorded.data).toEqual({ companyId: (job.data as { companyId: string }).companyId, correlationId: 'corr-1' });

    const old = new Date(Date.now() - 400 * 86_400_000);
    const oldJob = `ret-old-${randomUUID()}`;
    const marker = randomUUID();
    await asSystem(async () => {
      await prisma.jobFailure.create({ data: { queue: 'e2e-retention', jobName: 'old', jobId: oldJob, failedAt: old } });
      await prisma.auditLog.create({ data: { action: AuditAction.CREATE, entityType: 'E2eRetention', entityId: marker, createdAt: new Date(Date.now() - 800 * 86_400_000) } });
    });
    const retention = app.get(DataRetentionService);

    // Default: job failures past 30 days go; audit logs are kept.
    auditDays = undefined;
    const first = await retention.runIfDue(new Date(), true);
    expect(first?.auditLogs).toBeNull();
    expect(await asSystem(() => prisma.jobFailure.count({ where: { jobId: oldJob } }))).toBe(0);
    expect(await asSystem(() => prisma.jobFailure.count({ where: { jobId } }))).toBe(1);
    expect(await asSystem(() => prisma.auditLog.count({ where: { entityId: marker } }))).toBe(1);

    // A value under a year is ignored, never deleting evidence.
    auditDays = '30';
    await retention.runIfDue(new Date(), true);
    expect(await asSystem(() => prisma.auditLog.count({ where: { entityId: marker } }))).toBe(1);

    // Two years configured: the 800-day-old row goes.
    auditDays = '730';
    await retention.runIfDue(new Date(), true);
    expect(await asSystem(() => prisma.auditLog.count({ where: { entityId: marker } }))).toBe(0);

    await asSystem(() => prisma.jobFailure.deleteMany({ where: { jobId } }));
  });
});
