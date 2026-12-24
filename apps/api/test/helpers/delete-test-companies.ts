import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../src/prisma/prisma.service';

const MAX_ATTEMPTS = 5;

/**
 * Deletes e2e test companies, with the rows that would otherwise block it.
 *
 * Metering (tenant_usage_*, tenant_quota_*, tenant_operations,
 * tenant_storage_objects), support sessions and, since release 13, SaaS
 * invoices and credit notes (subscription_invoices) reference companies with
 * ON DELETE RESTRICT on purpose: in production they are billing and audit
 * evidence and must not disappear with a company. Every authenticated request a
 * test makes records usage for its tenant, partly from background workers, so a
 * plain `company.deleteMany` fails on those foreign keys. A failed delete in
 * `afterAll` also skipped `app.close()`, and the app's queue workers then ran
 * into the next test file.
 *
 * The app is still running, so usage can still be written while this runs. The
 * companies are deliberately not locked up front: the usage aggregator locks
 * event rows and then needs the company row, so locking companies first
 * deadlocks with it. Instead a usage row written after the cleanup makes the
 * company delete fail its foreign key check, and the whole transaction is
 * retried, as it is when Postgres picks it as a deadlock victim.
 */
export async function deleteTestCompanies(prisma: PrismaService, companyIds: readonly string[]): Promise<void> {
  const ids = [...new Set(companyIds)];
  if (ids.length === 0) return;
  for (let attempt = 1; ; attempt++) {
    try {
      await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        const byCompany = { where: { companyId: { in: ids } } };
        // Children before their parents: actions reference sessions, reservations reference budgets.
        await tx.supportSessionAction.deleteMany(byCompany);
        await tx.supportSession.deleteMany(byCompany);
        await tx.tenantQuotaReservation.deleteMany(byCompany);
        await tx.tenantQuotaBudget.deleteMany(byCompany);
        await tx.tenantUsageEvent.deleteMany(byCompany);
        await tx.tenantUsageAggregate.deleteMany(byCompany);
        await tx.tenantUsageRollup.deleteMany(byCompany);
        await tx.tenantUsageReceipt.deleteMany(byCompany);
        await tx.tenantUsageAlert.deleteMany(byCompany);
        await tx.tenantUsageSnapshot.deleteMany(byCompany);
        await tx.tenantStorageObject.deleteMany(byCompany);
        await tx.tenantOperation.deleteMany(byCompany);
        // Tax records: kept when a real company goes, so tests remove them first (credit notes and payments only point
        // at an invoice with ON DELETE SET NULL).
        await tx.subscriptionInvoice.deleteMany(byCompany);
        await tx.company.deleteMany({ where: { id: { in: ids } } });
        // Each company is looked up in every table that points at it, about 250: several at once can take over 5 seconds.
      }, { timeout: 30_000 });
      return;
    } catch (err) {
      // P2003: a usage row arrived after the cleanup. P2034: write conflict or deadlock.
      const retryable = err instanceof Prisma.PrismaClientKnownRequestError && (err.code === 'P2003' || err.code === 'P2034');
      if (!retryable || attempt >= MAX_ATTEMPTS) throw err;
    }
  }
}
