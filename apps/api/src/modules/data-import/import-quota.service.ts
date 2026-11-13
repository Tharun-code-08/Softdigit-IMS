import { ForbiddenException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ImportDomain, Prisma, SubscriptionPlan } from '@prisma/client';
import { IMPORT_LIMITS, type ImportLimits } from '../../common/plans/plan-config';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import { SubscriptionService } from '../billing/subscription.service';
import { ACTIVE_STATUSES } from './import-state';

/** A platform admin can give one company different limits (partial override). */
export const importLimitsOverrideKey = (companyId: string) => `import_limits_v1:company:${companyId}`;

export class ImportQuotaExceededException extends HttpException {
  constructor(code: string, message: string, details: Record<string, unknown>) {
    super({ code, message, details }, HttpStatus.TOO_MANY_REQUESTS);
  }
}

export type QuotaView = {
  plan: SubscriptionPlan;
  limits: ImportLimits;
  period: { start: string; end: string };
  usage: { importsConfirmed: number; rowsCommitted: number; activeImports: number };
  remaining: { imports: number; concurrent: number };
};

/** First day of the month (UTC) for `at`. */
export function periodStart(at = new Date()): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
}

function periodEnd(start: Date): Date {
  return new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
}

/** Merges a partial override over the plan limits, ignoring anything malformed. */
export function applyOverride(base: ImportLimits, override: unknown): ImportLimits {
  if (!override || typeof override !== 'object' || Array.isArray(override)) return base;
  const o = override as Record<string, unknown>;
  const positive = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : fallback);
  const domains = Array.isArray(o.domains) && o.domains.every((d) => typeof d === 'string' && d in ImportDomain)
    ? (o.domains as ImportLimits['domains'])
    : base.domains;
  return {
    maxFileBytes: positive(o.maxFileBytes, base.maxFileBytes),
    maxRowsPerImport: positive(o.maxRowsPerImport, base.maxRowsPerImport),
    maxImportsPerMonth: positive(o.maxImportsPerMonth, base.maxImportsPerMonth),
    maxConcurrentImports: positive(o.maxConcurrentImports, base.maxConcurrentImports),
    domains,
    templates: typeof o.templates === 'boolean' ? o.templates : base.templates,
  };
}

/**
 * Import limits per company: plan defaults from plan-config, optionally
 * overridden per company. Counting happens in the same transaction as the state
 * change it guards, under a per-company advisory lock, so concurrent requests
 * and retries cannot get past a limit.
 */
@Injectable()
export class ImportQuotaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionService,
  ) {}

  async limits(companyId: string): Promise<{ plan: SubscriptionPlan; limits: ImportLimits }> {
    const plan = (await this.subscriptions.currentPlan(companyId)) ?? SubscriptionPlan.TRIAL;
    const override = await TenantContext.runWithSystemAccess(() =>
      this.prisma.systemSetting.findUnique({ where: { key: importLimitsOverrideKey(companyId) }, select: { value: true } }),
    );
    return { plan, limits: applyOverride(IMPORT_LIMITS[plan], override?.value) };
  }

  async view(companyId: string): Promise<QuotaView> {
    const { plan, limits } = await this.limits(companyId);
    const start = periodStart();
    const [usage, active] = await Promise.all([
      this.prisma.importQuotaUsage.findUnique({ where: { companyId_periodStart: { companyId, periodStart: start } } }),
      this.prisma.importJob.count({ where: { companyId, status: { in: [...ACTIVE_STATUSES] } } }),
    ]);
    const confirmed = usage?.importsConfirmed ?? 0;
    return {
      plan,
      limits,
      period: { start: start.toISOString().slice(0, 10), end: periodEnd(start).toISOString().slice(0, 10) },
      usage: { importsConfirmed: confirmed, rowsCommitted: usage?.rowsCommitted ?? 0, activeImports: active },
      remaining: { imports: Math.max(0, limits.maxImportsPerMonth - confirmed), concurrent: Math.max(0, limits.maxConcurrentImports - active) },
    };
  }

  async lock(tx: Prisma.TransactionClient, companyId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`import-quota:${companyId}`}, 0))`;
  }

  assertDomain(limits: ImportLimits, domain: ImportDomain) {
    if (!limits.domains.includes(domain)) {
      throw new ForbiddenException({ code: 'IMPORT_DOMAIN_NOT_IN_PLAN', message: `Importing ${domain.toLowerCase().replace(/_/g, ' ')} is not included in your plan`, details: { domain } });
    }
  }

  assertFileSize(limits: ImportLimits, bytes: number) {
    if (bytes > limits.maxFileBytes) {
      throw new ImportQuotaExceededException('IMPORT_FILE_TOO_LARGE', `The file is ${(bytes / 1048576).toFixed(1)} MB; your plan allows ${(limits.maxFileBytes / 1048576).toFixed(0)} MB per import`, { maxFileBytes: limits.maxFileBytes, fileBytes: bytes });
    }
  }

  /** Inside the transaction that creates the job, after `lock`. */
  async assertConcurrency(tx: Prisma.TransactionClient, companyId: string, limits: ImportLimits) {
    const active = await tx.importJob.count({ where: { companyId, status: { in: [...ACTIVE_STATUSES] } } });
    if (active >= limits.maxConcurrentImports) {
      throw new ImportQuotaExceededException('IMPORT_CONCURRENCY_LIMIT', `You have ${active} import(s) in progress; your plan allows ${limits.maxConcurrentImports} at a time. Finish or cancel one first.`, { active, maxConcurrentImports: limits.maxConcurrentImports });
    }
  }

  /** Counts a confirmed import against the month, inside the confirming transaction, after `lock`. */
  async consumeImport(tx: Prisma.TransactionClient, companyId: string, limits: ImportLimits, fileBytes: number) {
    const start = periodStart();
    const usage = await tx.importQuotaUsage.findUnique({ where: { companyId_periodStart: { companyId, periodStart: start } } });
    const used = usage?.importsConfirmed ?? 0;
    if (used >= limits.maxImportsPerMonth) {
      throw new ImportQuotaExceededException('IMPORT_MONTHLY_LIMIT', `Your plan allows ${limits.maxImportsPerMonth} imports a month and ${used} have been run. The limit resets on ${periodEnd(start).toISOString().slice(0, 10)}.`, { used, maxImportsPerMonth: limits.maxImportsPerMonth });
    }
    await tx.importQuotaUsage.upsert({
      where: { companyId_periodStart: { companyId, periodStart: start } },
      create: { companyId, periodStart: start, importsConfirmed: 1, bytesUploaded: BigInt(fileBytes) },
      update: { importsConfirmed: { increment: 1 }, bytesUploaded: { increment: BigInt(fileBytes) } },
    });
  }

  /** Records committed rows (inside the commit transaction). */
  async recordRows(tx: Prisma.TransactionClient, companyId: string, rows: number) {
    const start = periodStart();
    await tx.importQuotaUsage.upsert({
      where: { companyId_periodStart: { companyId, periodStart: start } },
      create: { companyId, periodStart: start, rowsCommitted: rows },
      update: { rowsCommitted: { increment: rows } },
    });
  }
}
