import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  AccountingBooksStatus,
  AuditAction,
  BudgetStatus,
  DeferredScheduleStatus,
  GlPartyType,
  GlVoucherType,
  InvoiceDiscountingStatus,
  JournalEntryStatus,
  PaymentEntryStatus,
  Prisma,
  RecurringJournalStatus,
} from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { lockBooksConfig } from '../core/books-guards';
import { LedgerPostingService, toLedgerHttpError } from '../ledger/ledger-posting.service';
import { accountsProblem, balanceOfDimensions, type DimensionBalance, type MergeAccount, transferLines } from './account-merge';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const accountSelect = { id: true, code: true, name: true, rootType: true, accountType: true, isGroup: true, isActive: true, isFrozen: true, templateKey: true, currency: true, mergedIntoId: true } satisfies Prisma.GlAccountSelect;
const LIVE_DISCOUNTING = [InvoiceDiscountingStatus.DRAFT, InvoiceDiscountingStatus.DISBURSED];

/** What a merge points at the new account: how many of each. */
export type MergeReferences = {
  assetCategories: number;
  bankRules: number;
  budgetLines: number;
  deferredSchedules: number;
  invoiceDiscountings: number;
  modesOfPayment: number;
  recurringJournalLines: number;
  taxTemplateLines: number;
  tdsSections: number;
  statementRows: number;
};

type Db = Prisma.TransactionClient;

/**
 * Account merge (accounting roadmap 8.2c): a ledger account folded into another. The ledger is never rewritten, so:
 * - the old account's balance moves to the new one by a voucher dated today, dimension by dimension (shop, cost center,
 *   party): its history stays where it was posted, and from today the new account carries it;
 * - everything set up to post to the old account is pointed at the new one (asset categories, bank rules, active and
 *   draft budgets, live deferred schedules and invoice discountings, modes of payment, running recurring journals, tax
 *   template lines, TDS sections and custom statement rows); finished documents keep the account they posted to;
 * - the old account is frozen, made inactive and marked as merged into the new one.
 *
 * Refused for a system account (one the books post to by themselves), an account a company bank account is on (its
 * reconciliation sits on its entries), while a draft or pending journal or payment entry uses it (changing those would
 * go round their approval), and while it has entries dated after today.
 */
@Injectable()
export class AccountMergeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ledger: LedgerPostingService,
  ) {}

  async history(companyId: string) {
    const rows = await this.prisma.accountMerge.findMany({
      where: { companyId },
      include: { source: { select: { code: true, name: true } }, target: { select: { code: true, name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((r) => ({ id: r.id, source: r.source, target: r.target, mergeDate: iso(r.mergeDate), moved: r.moved, reason: r.reason, at: r.createdAt }));
  }

  /** What the merge would move and point at the new account, and what (if anything) stands in its way. Changes nothing. */
  async preview(companyId: string, sourceId: string, targetId: string) {
    return this.prisma.$transaction((tx) => this.plan(tx, companyId, sourceId, targetId));
  }

  async merge(user: RequestUser, companyId: string, input: { sourceAccountId: string; targetAccountId: string; reason: string }) {
    const reason = input.reason.trim();
    if (reason.length < 3) throw new BadRequestException('Give a reason of at least 3 characters');
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          // Serialised with other changes to the chart and with activation.
          await lockBooksConfig(tx, companyId);
          const plan = await this.plan(tx, companyId, input.sourceAccountId, input.targetAccountId);
          if (plan.blockers.length) throw new ConflictException(`${plan.source.code} ${plan.source.name} cannot be merged: ${plan.blockers.join('; ')}`);
          const { source, target } = plan;
          const mergeId = randomUUID();

          // 1. The balance moves to the new account, dimension by dimension, dated today.
          const lines = transferLines(source.id, target.id, plan.balances);
          let voucherId: string | null = null;
          if (lines.length) {
            const { voucher } = await this.ledger.post(tx, {
              companyId,
              voucherType: GlVoucherType.SYSTEM,
              sourceType: 'ACCOUNT_MERGE',
              sourceId: mergeId,
              sourceEvent: 'POST',
              postingDate: plan.today,
              reference: `${source.code} into ${target.code}`,
              description: `${source.code} ${source.name} merged into ${target.code} ${target.name}: ${reason}`.slice(0, 500),
              lines: lines.map((l) => ({ ...l, partyType: l.partyType as GlPartyType | null })),
              createdById: user.id,
            });
            voucherId = voucher.id;
          }

          // 2. Everything set up to post to the old account points at the new one.
          const references = await this.redirect(tx, companyId, source.id, target.id);

          // 3. The old account is closed for posting and marked as merged.
          await tx.glAccount.update({ where: { id: source.id }, data: { isFrozen: true, isActive: false, mergedIntoId: target.id, updatedById: user.id } });
          const moved = { balance: plan.balance, dimensions: plan.balances.length, references } as unknown as Prisma.InputJsonValue;
          await tx.accountMerge.create({ data: { id: mergeId, companyId, sourceAccountId: source.id, targetAccountId: target.id, mergeDate: plan.today, voucherId, moved, reason, createdById: user.id } });
          await this.audit.logTenant(
            user,
            { action: AuditAction.UPDATE, entityType: 'GL_ACCOUNT_MERGE', entityId: mergeId, newValues: { source: `${source.code} ${source.name}`, target: `${target.code} ${target.name}`, balance: plan.balance, voucherId, references, reason } },
            tx,
          );
          return { id: mergeId, source: { id: source.id, code: source.code, name: source.name }, target: { id: target.id, code: target.code, name: target.name }, balance: plan.balance, voucherId, references };
        },
        { timeout: 30_000, maxWait: 10_000 },
      );
    } catch (error) {
      // A locked period today, or a frozen account: the balance cannot move.
      throw toLedgerHttpError(error);
    }
  }

  // ---------------------------------------------------------------------------------------------------------------

  private async plan(tx: Db, companyId: string, sourceId: string, targetId: string) {
    const [source, target, settings] = await Promise.all([
      tx.glAccount.findFirst({ where: { id: sourceId, companyId }, select: accountSelect }),
      tx.glAccount.findFirst({ where: { id: targetId, companyId }, select: accountSelect }),
      tx.accountingSettings.findUnique({ where: { companyId }, select: { status: true } }),
    ]);
    if (!source || !target) throw new NotFoundException('Account not found');
    const today = await this.today(tx, companyId);
    const blockers: string[] = [];
    const problem = accountsProblem(source as MergeAccount, target as MergeAccount);
    if (problem) blockers.push(problem);

    const [bank, journals, payments, later, balances] = await Promise.all([
      tx.companyBankAccount.findFirst({ where: { companyId, glAccountId: source.id }, select: { id: true } }),
      tx.journalEntry.findMany({ where: { companyId, status: { in: [JournalEntryStatus.DRAFT, JournalEntryStatus.PENDING_APPROVAL] }, items: { some: { accountId: source.id } } }, select: { entryNumber: true }, take: 5 }),
      tx.paymentEntry.findMany({ where: { companyId, status: PaymentEntryStatus.PENDING_APPROVAL, accountId: source.id }, select: { entryNumber: true }, take: 5 }),
      tx.glEntry.count({ where: { companyId, accountId: source.id, postingDate: { gt: today } } }),
      tx.$queryRaw<{ shop_id: string | null; cost_center_id: string | null; party_type: string | null; party_id: string | null; amount: Prisma.Decimal }[]>(Prisma.sql`
        SELECT shop_id, cost_center_id, party_type::text AS party_type, party_id, sum(debit - credit) AS amount
        FROM gl_entries WHERE company_id = ${companyId}::uuid AND account_id = ${source.id}::uuid
        GROUP BY 1, 2, 3, 4 HAVING sum(debit - credit) <> 0`),
    ]);
    if (bank) blockers.push('a company bank account is on it (its reconciliation sits on its entries)');
    if (journals.length) blockers.push(`journals not yet posted use it (${journals.map((j) => j.entryNumber ?? 'draft').join(', ')}): post, change or delete them first`);
    if (payments.length) blockers.push(`payment entries waiting for approval use it (${payments.map((p) => p.entryNumber).join(', ')})`);
    if (later) blockers.push(`it has ${later} line(s) dated after today`);
    const dims: DimensionBalance[] = balances.map((b) => ({ shopId: b.shop_id, costCenterId: b.cost_center_id, partyType: b.party_type, partyId: b.party_id, amount: b.amount }));
    if (dims.length && settings?.status !== AccountingBooksStatus.ACTIVE) blockers.push('its balance can move only while the books are active');

    return {
      source,
      target,
      today,
      balances: dims,
      /** Debit positive. */
      balance: balanceOfDimensions(dims).toFixed(2),
      references: await this.countReferences(tx, companyId, source.id),
      blockers,
      canMerge: blockers.length === 0,
    };
  }

  private async countReferences(tx: Db, companyId: string, id: string): Promise<MergeReferences> {
    const [assetCategories, bankRules, budgetLines, deferredSchedules, invoiceDiscountings, modesOfPayment, recurringJournalLines, taxTemplateLines, tdsSections, statementRows] = await Promise.all([
      tx.assetCategory.count({ where: { companyId, OR: [{ assetAccountId: id }, { accumulatedDepreciationAccountId: id }, { depreciationAccountId: id }] } }),
      tx.bankMatchingRule.count({ where: { companyId, accountId: id } }),
      tx.budgetAccount.count({ where: { companyId, accountId: id, budget: { status: { in: [BudgetStatus.DRAFT, BudgetStatus.ACTIVE] } } } }),
      tx.deferredSchedule.count({ where: { companyId, status: DeferredScheduleStatus.ACTIVE, OR: [{ recognizeAccountId: id }, { deferredAccountId: id }] } }),
      tx.invoiceDiscounting.count({ where: { companyId, status: { in: LIVE_DISCOUNTING }, OR: [{ bankAccountId: id }, { loanAccountId: id }, { chargesAccountId: id }] } }),
      tx.modeOfPayment.count({ where: { companyId, accountId: id } }),
      tx.recurringJournalLine.count({ where: { companyId, accountId: id, recurringJournal: { status: { in: [RecurringJournalStatus.ACTIVE, RecurringJournalStatus.PAUSED] } } } }),
      tx.taxTemplateItem.count({ where: { accountId: id, template: { companyId } } }),
      tx.tdsSection.count({ where: { companyId, accountId: id } }),
      tx.financialStatementRow.count({ where: { companyId, accountIds: { has: id } } }),
    ]);
    return { assetCategories, bankRules, budgetLines, deferredSchedules, invoiceDiscountings, modesOfPayment, recurringJournalLines, taxTemplateLines, tdsSections, statementRows };
  }

  /** Points everything set up to post to `from` at `to`, and says how many of each. */
  private async redirect(tx: Db, companyId: string, from: string, to: string): Promise<MergeReferences> {
    const counted = await this.countReferences(tx, companyId, from);
    for (const column of ['assetAccountId', 'accumulatedDepreciationAccountId', 'depreciationAccountId'] as const) {
      await tx.assetCategory.updateMany({ where: { companyId, [column]: from }, data: { [column]: to } });
    }
    await tx.bankMatchingRule.updateMany({ where: { companyId, accountId: from }, data: { accountId: to } });

    // A budget line per account: one that already has the new account takes the old one's amount too.
    const lines = await tx.budgetAccount.findMany({ where: { companyId, accountId: from, budget: { status: { in: [BudgetStatus.DRAFT, BudgetStatus.ACTIVE] } } } });
    for (const line of lines) {
      const existing = await tx.budgetAccount.findUnique({ where: { budgetId_accountId: { budgetId: line.budgetId, accountId: to } } });
      if (existing) {
        await tx.budgetAccount.update({ where: { id: existing.id }, data: { amount: existing.amount.add(line.amount) } });
        await tx.budgetAccount.delete({ where: { id: line.id } });
      } else {
        await tx.budgetAccount.update({ where: { id: line.id }, data: { accountId: to } });
      }
    }

    for (const column of ['recognizeAccountId', 'deferredAccountId'] as const) {
      await tx.deferredSchedule.updateMany({ where: { companyId, status: DeferredScheduleStatus.ACTIVE, [column]: from }, data: { [column]: to } });
    }
    for (const column of ['bankAccountId', 'loanAccountId', 'chargesAccountId'] as const) {
      await tx.invoiceDiscounting.updateMany({ where: { companyId, status: { in: LIVE_DISCOUNTING }, [column]: from }, data: { [column]: to } });
    }
    await tx.modeOfPayment.updateMany({ where: { companyId, accountId: from }, data: { accountId: to } });
    await tx.recurringJournalLine.updateMany({ where: { companyId, accountId: from, recurringJournal: { status: { in: [RecurringJournalStatus.ACTIVE, RecurringJournalStatus.PAUSED] } } }, data: { accountId: to } });
    await tx.taxTemplateItem.updateMany({ where: { accountId: from, template: { companyId } }, data: { accountId: to } });
    await tx.tdsSection.updateMany({ where: { companyId, accountId: from }, data: { accountId: to } });
    // Custom statement rows list accounts: the old one is replaced, without listing the new one twice.
    await tx.$executeRaw`
      UPDATE financial_statement_rows
      SET account_ids = ARRAY(SELECT DISTINCT unnest(array_replace(account_ids, ${from}::uuid, ${to}::uuid)))
      WHERE company_id = ${companyId}::uuid AND ${from}::uuid = ANY(account_ids)`;
    return counted;
  }

  private async today(tx: Db, companyId: string): Promise<Date> {
    const regional = await tx.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
  }
}
