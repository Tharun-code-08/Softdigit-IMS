import { ConflictException, Injectable } from '@nestjs/common';
import { AccountingBooksStatus, AccountingPeriodStatus, AuditAction, GlRootType, JournalEntryStatus, JournalEntryType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import { resolveRolePermissions } from '../../../common/auth/role-permissions';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { isValidGstin } from '../../../common/utils/gstin';
import { AuditService } from '../../audit/audit.service';
import { assertBooksSetUp, lockBooksConfig } from './books-guards';
import { OpeningBalancesService, type OpeningGap } from '../opening/opening-balances.service';
import { isValidPan, REQUIRED_ACCOUNT_KEYS, requiredAccountTypes } from './required-accounts';
import { memberOf, roleInCompany } from '../../../common/auth/company-members';

/** BLOCKER checks must pass before activation; WARNING checks are advice. */
export type ReadinessSeverity = 'BLOCKER' | 'WARNING';

export type ReadinessCheck = {
  key: string;
  severity: ReadinessSeverity;
  ok: boolean;
  title: string;
  /** What is wrong (or, when ok, what was found). */
  detail: string;
  /** Opening balances the books are still missing (the opening_balances check only). */
  gaps?: OpeningGap[];
};

export type Readiness = {
  books: AccountingBooksStatus;
  /** True when every BLOCKER passes and the books are still being set up. */
  canActivate: boolean;
  checks: ReadinessCheck[];
};

const DAY_MS = 86_400_000;
const NEXT_YEAR_WARNING_DAYS = 60;
const iso = (d: Date) => d.toISOString().slice(0, 10);

type Db = Prisma.TransactionClient | PrismaService;

/**
 * The checks a company's books must pass before they go live (the audit's
 * findings, as product behaviour), and activation itself.
 */
@Injectable()
export class AccountingReadinessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly opening: OpeningBalancesService,
  ) {}

  async readiness(companyId: string, now: Date = new Date()): Promise<Readiness> {
    const settings = await assertBooksSetUp(this.prisma as unknown as Prisma.TransactionClient, companyId);
    const checks = await this.checks(this.prisma, companyId, settings, now);
    return { books: settings.status, canActivate: settings.status === AccountingBooksStatus.SETTING_UP && blockersPass(checks), checks };
  }

  /**
   * Activate the books: every blocker re-checked under the exclusive books lock
   * (no posting, period change or chart edit runs meanwhile), then status ACTIVE
   * and the books start today in the company's time zone.
   */
  async activate(user: RequestUser, companyId: string, now: Date = new Date()) {
    return this.prisma.$transaction(
      async (tx) => {
        await lockBooksConfig(tx, companyId);
        const settings = await assertBooksSetUp(tx, companyId);
        if (settings.status === AccountingBooksStatus.ACTIVE) throw new ConflictException('The books are already active');
        const checks = await this.checks(tx, companyId, settings, now);
        const failing = checks.filter((check) => check.severity === 'BLOCKER' && !check.ok);
        if (failing.length) {
          throw new ConflictException({
            code: 'BOOKS_NOT_READY',
            message: `The books cannot be activated yet: ${failing.map((check) => check.title.toLowerCase()).join('; ')}`,
            checks: failing,
          });
        }
        const booksStartDate = businessDate(now, await timeZoneOf(tx, companyId));
        const activated = await tx.accountingSettings.update({
          where: { companyId },
          data: { status: AccountingBooksStatus.ACTIVE, booksStartDate, activatedAt: now, updatedById: user.id },
        });
        await this.audit.logTenant(
          user,
          {
            action: AuditAction.UPDATE,
            entityType: 'ACCOUNTING_BOOKS',
            entityId: companyId,
            oldValues: { status: settings.status },
            newValues: { status: activated.status, booksStartDate: iso(booksStartDate), warnings: checks.filter((c) => !c.ok).map((c) => c.key) },
          },
          tx,
        );
        return { status: activated.status, booksStartDate: iso(booksStartDate), activatedAt: activated.activatedAt };
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
  }

  private async checks(
    db: Db,
    companyId: string,
    settings: { status: AccountingBooksStatus; pan: string | null; chartTemplate: string | null; journalApprovalThreshold: Prisma.Decimal | null },
    now: Date,
  ): Promise<ReadinessCheck[]> {
    const timeZone = await timeZoneOf(db, companyId);
    const today = businessDate(now, timeZone);
    const [company, shops, accounts, costCenters, fiscalYears, openingPosted, pendingJournals, unvalued, zoho, users] = await Promise.all([
      db.company.findUnique({ where: { id: companyId }, select: { address: true } }),
      db.shop.findMany({ where: { companyId, isActive: true }, select: { id: true, shopName: true, taxId: true }, orderBy: { shopNumber: 'asc' } }),
      db.glAccount.findMany({
        where: { companyId },
        select: { id: true, code: true, name: true, templateKey: true, rootType: true, accountType: true, isGroup: true, isActive: true, isFrozen: true },
      }),
      db.costCenter.findMany({ where: { companyId, isActive: true, shopId: { not: null } }, select: { shopId: true } }),
      db.fiscalYear.findMany({ where: { companyId }, include: { periods: true }, orderBy: { startDate: 'asc' } }),
      db.journalEntry.count({ where: { companyId, entryType: JournalEntryType.OPENING, status: JournalEntryStatus.POSTED } }),
      db.journalEntry.count({ where: { companyId, status: JournalEntryStatus.PENDING_APPROVAL } }),
      db.$queryRaw<{ n: bigint }[]>(Prisma.sql`
        SELECT count(*)::bigint AS n FROM stock_summary ss JOIN shops s ON s.id = ss.shop_id
        WHERE s.company_id = ${companyId}::uuid AND ss.current_stock > 0 AND ss.stock_value <= 0`),
      db.integrationConnection.count({ where: { companyId, kind: 'ZOHO_BOOKS' } }),
      db.user.findMany({ where: { isActive: true, deletedAt: null, ...memberOf(companyId) }, select: { id: true, role: true, memberships: { where: { companyId }, select: { role: true }, take: 1 } } }),
    ]);

    const checks: ReadinessCheck[] = [];

    // Blockers.
    checks.push({
      key: 'pan',
      severity: 'BLOCKER',
      ok: isValidPan(settings.pan),
      title: 'Company PAN',
      detail: isValidPan(settings.pan) ? `PAN ${settings.pan}` : 'Enter the company PAN (needed for TDS and GST returns).',
    });

    const expectedTypes = requiredAccountTypes(settings.chartTemplate ?? 'INDIA_STANDARD');
    const byKey = new Map(accounts.filter((a) => a.templateKey).map((a) => [a.templateKey!, a]));
    const accountProblems: string[] = [];
    for (const key of REQUIRED_ACCOUNT_KEYS) {
      const account = byKey.get(key);
      const label = account ? `${account.code} ${account.name}` : key.replace(/_/g, ' ');
      if (!account) accountProblems.push(`${label} is missing`);
      else if (account.isGroup) accountProblems.push(`${label} is a group`);
      else if (!account.isActive) accountProblems.push(`${label} is inactive`);
      else if (account.isFrozen) accountProblems.push(`${label} is frozen`);
      else if (expectedTypes.has(key) && expectedTypes.get(key) !== account.accountType) {
        accountProblems.push(`${label} should be of type ${String(expectedTypes.get(key) ?? 'none').toLowerCase().replace(/_/g, ' ')}`);
      }
    }
    checks.push({
      key: 'default_accounts',
      severity: 'BLOCKER',
      ok: accountProblems.length === 0,
      title: 'Default accounts',
      detail: accountProblems.length ? accountProblems.join('; ') : `All ${REQUIRED_ACCOUNT_KEYS.length} accounts that automatic posting uses are in place.`,
    });

    const banks = accounts.filter((a) => a.accountType === 'BANK' && a.rootType === GlRootType.ASSET && !a.isGroup && a.isActive);
    checks.push({
      key: 'bank_account',
      severity: 'BLOCKER',
      ok: banks.length > 0,
      title: 'Bank account',
      detail: banks.length ? banks.map((a) => `${a.code} ${a.name}`).join(', ') : 'Add at least one bank account under Bank Accounts, so receipts and payments by bank have somewhere to go.',
    });

    const currentYear = fiscalYears.find((fy) => fy.startDate <= today && fy.endDate >= today);
    const currentPeriod = currentYear?.periods.find((p) => p.startDate <= today && p.endDate >= today);
    const periodOpen = currentPeriod?.status === AccountingPeriodStatus.OPEN;
    checks.push({
      key: 'current_period',
      severity: 'BLOCKER',
      ok: periodOpen,
      title: 'Current period open',
      detail: !currentYear
        ? `There is no fiscal year covering ${iso(today)}; add it.`
        : !periodOpen
          ? `${currentPeriod?.name ?? 'The current period'} is ${String(currentPeriod?.status ?? 'missing').toLowerCase()}; reopen it.`
          : `${currentPeriod!.name} in fiscal year ${currentYear.label} is open.`,
    });

    const temporary = byKey.get('temporary_opening');
    const temporaryBalance = temporary
      ? await db.glEntry.aggregate({ where: { companyId, accountId: temporary.id }, _sum: { debit: true, credit: true } })
      : null;
    const temporaryNet = temporaryBalance ? (temporaryBalance._sum.debit ?? new Prisma.Decimal(0)).sub(temporaryBalance._sum.credit ?? new Prisma.Decimal(0)) : new Prisma.Decimal(0);
    checks.push({
      key: 'temporary_opening_cleared',
      severity: 'BLOCKER',
      ok: temporaryNet.eq(0),
      title: 'Opening balances agree',
      detail: temporaryNet.eq(0)
        ? 'Temporary Opening is at zero.'
        : `Temporary Opening holds ${temporaryNet.abs().toFixed(2)} ${temporaryNet.gt(0) ? 'Dr' : 'Cr'}: the opening balances do not add up. Post the missing side or correct an opening entry.`,
    });

    // Warnings.
    // Once the books are active nothing more can be opened, so there is nothing to ask for.
    const gaps = settings.status === AccountingBooksStatus.SETTING_UP ? await this.opening.openingGaps(db, companyId, now) : [];
    checks.push({
      key: 'opening_balances',
      severity: 'WARNING',
      ok: openingPosted > 0 && gaps.length === 0,
      title: 'Opening balances posted',
      detail: gaps.length
        ? 'Some balances are not in the books yet. After activation nothing can be dated before the start date, so post them first.'
        : openingPosted
          ? `${openingPosted} opening ${openingPosted === 1 ? 'entry' : 'entries'} posted.`
          : 'No opening entries yet. After activation nothing can be dated before the start date, so post opening balances (stock, receivables, payables, bank and cash) first.',
      gaps,
    });

    const withoutGstin = shops.filter((shop) => !isValidGstin(shop.taxId));
    checks.push({
      key: 'gstin',
      severity: 'WARNING',
      ok: shops.length > 0 && withoutGstin.length === 0,
      title: 'GSTIN on every shop',
      detail: withoutGstin.length ? `No valid GSTIN on ${withoutGstin.map((s) => s.shopName).join(', ')}.` : 'Every active shop has a valid GSTIN.',
    });

    checks.push({
      key: 'company_address',
      severity: 'WARNING',
      ok: Boolean(company?.address?.trim()),
      title: 'Company address',
      detail: company?.address?.trim() ? 'Set.' : 'Add the registered address in company settings; it prints on statements.',
    });

    const roles = new Map<string, boolean>();
    let approvers = 0;
    for (const user of users) {
      // The role they hold in THIS company (their membership), not their last-used one.
      const role = roleInCompany(user);
      if (!roles.has(role.name)) {
        roles.set(role.name, holdsPermission(await resolveRolePermissions(db as never, companyId, role), 'accounting:approve'));
      }
      if (roles.get(role.name)) approvers++;
    }
    checks.push({
      key: 'maker_checker',
      severity: 'WARNING',
      ok: approvers >= 2,
      title: 'A second person can approve',
      detail:
        approvers >= 2
          ? `${approvers} people can approve journal entries.`
          : 'Only one person can approve journal entries, so nobody can check that person’s entries. Give a second person the Accountant role.',
    });

    checks.push({
      key: 'approval_threshold',
      severity: 'WARNING',
      ok: settings.journalApprovalThreshold !== null,
      title: 'Journal approval threshold',
      detail:
        settings.journalApprovalThreshold !== null
          ? `Entries of ${settings.journalApprovalThreshold.toFixed(2)} or more need a second person's approval.`
          : 'No threshold is set, so no journal entry needs approval.',
    });

    const coveredShops = new Set(costCenters.map((c) => c.shopId));
    const uncovered = shops.filter((shop) => !coveredShops.has(shop.id));
    checks.push({
      key: 'cost_centers',
      severity: 'WARNING',
      ok: uncovered.length === 0,
      title: 'Cost center for every shop',
      detail: uncovered.length ? `No cost center for ${uncovered.map((s) => s.shopName).join(', ')}.` : 'Every active shop has a cost center.',
    });

    const lastYear = fiscalYears[fiscalYears.length - 1];
    const daysLeft = lastYear ? Math.round((lastYear.endDate.getTime() - today.getTime()) / DAY_MS) : 0;
    const nextYearDue = Boolean(lastYear) && daysLeft <= NEXT_YEAR_WARNING_DAYS;
    checks.push({
      key: 'next_fiscal_year',
      severity: 'WARNING',
      ok: !nextYearDue,
      title: 'Next fiscal year',
      detail: nextYearDue ? `Fiscal year ${lastYear!.label} ends in ${Math.max(daysLeft, 0)} days and the next one has not been added.` : 'Not needed yet.',
    });

    const unvaluedRows = Number(unvalued[0]?.n ?? 0);
    checks.push({
      key: 'stock_valued',
      severity: 'WARNING',
      ok: unvaluedRows === 0,
      title: 'Stock has a cost',
      detail: unvaluedRows
        ? `${unvaluedRows} product and shop ${unvaluedRows === 1 ? 'balance has' : 'balances have'} quantity but no value; confirm their unit cost before posting opening stock.`
        : 'Every product in stock has a value.',
    });

    checks.push({
      key: 'pending_journals',
      severity: 'WARNING',
      ok: pendingJournals === 0,
      title: 'Nothing waiting for approval',
      detail: pendingJournals ? `${pendingJournals} journal ${pendingJournals === 1 ? 'entry is' : 'entries are'} waiting for approval.` : 'No journal entries are waiting.',
    });

    checks.push({
      key: 'external_books',
      severity: 'WARNING',
      ok: zoho === 0,
      title: 'No second set of books',
      detail: zoho ? 'A Zoho Books connection is set up. Running both can record the same sale twice; decide which books are the real ones.' : 'No outside accounting connection.',
    });

    return checks;
  }
}

function blockersPass(checks: ReadinessCheck[]): boolean {
  return checks.every((check) => check.severity !== 'BLOCKER' || check.ok);
}

async function timeZoneOf(db: Db, companyId: string): Promise<string> {
  const regional = await db.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
  return isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE;
}
