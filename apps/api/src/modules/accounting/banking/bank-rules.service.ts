import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, BankMatchMethod, BankRuleAction, BankRuleSide, BankTransactionStatus, GlAccountType, Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { accountNeedsShop } from '../ledger/ledger-posting.service';
import { BankReconciliationService } from './bank-reconciliation.service';
import { type BankRuleConditions, pickRule, ruleFits, type RuleLine, ruleTerms } from './bank-rules';

const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const lineSide = (t: { deposit: Prisma.Decimal.Value }) => (D(t.deposit).gt(0) ? 'IN' : 'OUT') as 'IN' | 'OUT';
const lineAmount = (t: { deposit: Prisma.Decimal.Value; withdrawal: Prisma.Decimal.Value }) => (D(t.deposit).gt(0) ? D(t.deposit) : D(t.withdrawal));
const asRuleLine = (t: { bankAccountId: string; deposit: Prisma.Decimal.Value; withdrawal: Prisma.Decimal.Value; description: string; reference: string | null }): RuleLine => ({
  bankAccountId: t.bankAccountId,
  side: lineSide(t),
  amount: lineAmount(t),
  description: t.description,
  reference: t.reference,
});

export type BankRuleInput = {
  name: string;
  bankAccountId?: string | null;
  priority?: number;
  isActive?: boolean;
  side?: BankRuleSide;
  matchText: string;
  amountMin?: number | null;
  amountMax?: number | null;
  action: BankRuleAction;
  accountId?: string | null;
  shopId?: string | null;
  remarks?: string | null;
};

export type RulesOutcome = { journals: number; ignored: number; needsApproval: number; skipped: number; failed: number };

const ruleInclude = {
  bankAccount: { select: { id: true, bankName: true, accountNumber: true } },
  account: { select: { id: true, code: true, name: true } },
  shop: { select: { id: true, shopName: true } },
} as const;

/**
 * Bank rules (accounting roadmap slice 5.2b): statement lines the books will not otherwise have (charges, interest,
 * standing transfers) recorded as bank journals against an account, or set aside, when their words, side and amount
 * fit. They run after the automatic matching (on import and from "Match automatically"), the first fitting rule by
 * priority handling a line, and never on a line the books may already hold (an uncleared posting of its exact amount
 * nearby) or whose journal would need approval.
 */
@Injectable()
export class BankRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reconciliation: BankReconciliationService,
    private readonly audit: AuditService,
  ) {}

  async list(companyId: string) {
    const rules = await this.prisma.bankMatchingRule.findMany({ where: { companyId }, orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }], include: ruleInclude });
    return rules.map((r) => this.describe(r));
  }

  async create(user: RequestUser, companyId: string, dto: BankRuleInput) {
    const data = await this.validated(companyId, dto);
    const rule = await this.prisma.bankMatchingRule.create({ data: { companyId, ...data, createdById: user.id } });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'BANK_RULE', entityId: rule.id, newValues: { name: rule.name, action: rule.action } });
    return this.one(companyId, rule.id);
  }

  async update(user: RequestUser, companyId: string, id: string, dto: Partial<BankRuleInput>) {
    const current = await this.prisma.bankMatchingRule.findFirst({ where: { id, companyId } });
    if (!current) throw new NotFoundException('Bank rule not found');
    const merged: BankRuleInput = {
      name: dto.name ?? current.name,
      bankAccountId: dto.bankAccountId !== undefined ? dto.bankAccountId : current.bankAccountId,
      priority: dto.priority ?? current.priority,
      isActive: dto.isActive ?? current.isActive,
      side: dto.side ?? current.side,
      matchText: dto.matchText ?? current.matchText,
      amountMin: dto.amountMin !== undefined ? dto.amountMin : current.amountMin ? Number(current.amountMin) : null,
      amountMax: dto.amountMax !== undefined ? dto.amountMax : current.amountMax ? Number(current.amountMax) : null,
      action: dto.action ?? current.action,
      accountId: dto.accountId !== undefined ? dto.accountId : current.accountId,
      shopId: dto.shopId !== undefined ? dto.shopId : current.shopId,
      remarks: dto.remarks !== undefined ? dto.remarks : current.remarks,
    };
    const data = await this.validated(companyId, merged);
    await this.prisma.bankMatchingRule.update({ where: { id }, data });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'BANK_RULE', entityId: id, newValues: dto as Prisma.InputJsonValue });
    return this.one(companyId, id);
  }

  /** Deletes a rule; the lines it handled stay as they are (their journals posted, or set aside). */
  async remove(user: RequestUser, companyId: string, id: string) {
    const current = await this.prisma.bankMatchingRule.findFirst({ where: { id, companyId }, select: { id: true, name: true } });
    if (!current) throw new NotFoundException('Bank rule not found');
    await this.prisma.bankMatchingRule.delete({ where: { id } });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'BANK_RULE', entityId: id, oldValues: { name: current.name } });
    return { deleted: true };
  }

  /** The lines still to reconcile that a rule (saved or being written) would handle now, at most 50 shown. */
  async preview(companyId: string, dto: { bankAccountId?: string | null; side?: BankRuleSide; matchText: string; amountMin?: number | null; amountMax?: number | null }) {
    const conditions = this.conditions(dto);
    if (!ruleTerms(conditions.matchText).length) throw new BadRequestException('Give the words or phrases to look for');
    const lines = await this.prisma.bankTransaction.findMany({
      where: { companyId, status: BankTransactionStatus.UNRECONCILED, matches: { none: {} }, ...(conditions.bankAccountId ? { bankAccountId: conditions.bankAccountId } : {}) },
      orderBy: [{ txnDate: 'desc' }, { seq: 'desc' }],
      take: 2000,
      select: { id: true, bankAccountId: true, txnDate: true, description: true, reference: true, deposit: true, withdrawal: true },
    });
    const fitting = lines.filter((l) => ruleFits(conditions, asRuleLine(l)));
    return {
      count: fitting.length,
      lines: fitting.slice(0, 50).map((l) => ({ id: l.id, bankAccountId: l.bankAccountId, txnDate: l.txnDate, description: l.description, reference: l.reference, side: lineSide(l), amount: lineAmount(l).toFixed(2) })),
    };
  }

  /** Runs the rules over a bank account's lines left unmatched. */
  async apply(user: RequestUser, companyId: string, accountId: string): Promise<RulesOutcome> {
    const outcome: RulesOutcome = { journals: 0, ignored: 0, needsApproval: 0, skipped: 0, failed: 0 };
    const account = await this.prisma.companyBankAccount.findFirst({ where: { id: accountId, companyId }, select: { id: true, glAccountId: true } });
    if (!account) throw new NotFoundException('Bank account not found');
    const rules = await this.prisma.bankMatchingRule.findMany({ where: { companyId, isActive: true, OR: [{ bankAccountId: null }, { bankAccountId: accountId }] } });
    if (!rules.length) return outcome;
    const [lines, settings] = await Promise.all([
      this.prisma.bankTransaction.findMany({
        where: { companyId, bankAccountId: accountId, status: BankTransactionStatus.UNRECONCILED, matches: { none: {} } },
        orderBy: [{ txnDate: 'asc' }, { seq: 'asc' }],
        take: 2000,
        select: { id: true, bankAccountId: true, txnDate: true, description: true, reference: true, deposit: true, withdrawal: true },
      }),
      this.prisma.accountingSettings.findUnique({ where: { companyId }, select: { journalApprovalThreshold: true } }),
    ]);
    const threshold = settings?.journalApprovalThreshold ?? null;
    const applied = new Map<string, number>();
    for (const line of lines) {
      const ruleLine = asRuleLine(line);
      const rule = pickRule(rules, ruleLine);
      if (!rule) continue;
      if (await this.reconciliation.hasOpenPostingLike(companyId, account.glAccountId, { side: ruleLine.side, amount: ruleLine.amount, txnDate: line.txnDate })) {
        outcome.skipped += 1;
        continue;
      }
      try {
        if (rule.action === BankRuleAction.IGNORE) {
          await this.reconciliation.setIgnored(user, companyId, line.id, true, rule.id);
          outcome.ignored += 1;
        } else {
          // A journal at or above the approval threshold would wait for an approver: leave the line to a person.
          if (threshold && ruleLine.amount.gte(threshold)) {
            outcome.needsApproval += 1;
            continue;
          }
          const remarks = `${rule.remarks?.trim() || line.description} (bank rule: ${rule.name})`;
          const result = await this.reconciliation.recordJournal(user, companyId, line.id, { accountId: rule.accountId!, shopId: rule.shopId ?? undefined, remarks }, { method: BankMatchMethod.RULE, ruleId: rule.id });
          if (!result.matched) {
            outcome.failed += 1;
            continue;
          }
          outcome.journals += 1;
        }
        applied.set(rule.id, (applied.get(rule.id) ?? 0) + 1);
      } catch {
        // The account was closed or frozen meanwhile, the period is locked, or someone matched the line: leave it.
        outcome.failed += 1;
      }
    }
    const now = new Date();
    for (const [ruleId, times] of applied) {
      await this.prisma.bankMatchingRule.update({ where: { id: ruleId }, data: { timesApplied: { increment: times }, lastAppliedAt: now } });
    }
    return outcome;
  }

  /** What "Match automatically" and every import do: the automatic matching, then the rules on what is left. */
  async autoReconcile(user: RequestUser, companyId: string, accountId: string) {
    const { matched } = await this.reconciliation.autoMatch(user, companyId, accountId);
    const rules = await this.apply(user, companyId, accountId);
    return { matched, rules };
  }

  // ---------------------------------------------------------------- helpers

  private async one(companyId: string, id: string) {
    const rule = await this.prisma.bankMatchingRule.findFirst({ where: { id, companyId }, include: ruleInclude });
    if (!rule) throw new NotFoundException('Bank rule not found');
    return this.describe(rule);
  }

  private describe(r: Prisma.BankMatchingRuleGetPayload<{ include: typeof ruleInclude }>) {
    return {
      id: r.id,
      name: r.name,
      bankAccountId: r.bankAccountId,
      bankAccount: r.bankAccount,
      priority: r.priority,
      isActive: r.isActive,
      side: r.side,
      matchText: r.matchText,
      amountMin: r.amountMin?.toFixed(2) ?? null,
      amountMax: r.amountMax?.toFixed(2) ?? null,
      action: r.action,
      accountId: r.accountId,
      account: r.account,
      shopId: r.shopId,
      shop: r.shop,
      remarks: r.remarks,
      timesApplied: r.timesApplied,
      lastAppliedAt: r.lastAppliedAt,
      createdAt: r.createdAt,
    };
  }

  private conditions(dto: { bankAccountId?: string | null; side?: BankRuleSide; matchText: string; amountMin?: number | null; amountMax?: number | null }): BankRuleConditions {
    return {
      bankAccountId: dto.bankAccountId ?? null,
      side: dto.side ?? BankRuleSide.ANY,
      matchText: dto.matchText,
      amountMin: dto.amountMin === null || dto.amountMin === undefined ? null : new Prisma.Decimal(dto.amountMin),
      amountMax: dto.amountMax === null || dto.amountMax === undefined ? null : new Prisma.Decimal(dto.amountMax),
    };
  }

  /** Checks a rule and returns what to store. */
  private async validated(companyId: string, dto: BankRuleInput) {
    const conditions = this.conditions(dto);
    if (!ruleTerms(conditions.matchText).length) throw new BadRequestException('Give the words or phrases to look for');
    if (conditions.amountMin && conditions.amountMax && conditions.amountMin.gt(conditions.amountMax)) throw new BadRequestException('The smallest amount is more than the largest');
    const bank = conditions.bankAccountId
      ? await this.prisma.companyBankAccount.findFirst({ where: { id: conditions.bankAccountId, companyId }, select: { id: true, glAccountId: true, shopId: true } })
      : null;
    if (conditions.bankAccountId && !bank) throw new NotFoundException('Bank account not found');
    if (dto.shopId && !(await this.prisma.shop.findFirst({ where: { id: dto.shopId, companyId }, select: { id: true } }))) throw new NotFoundException('Shop not found');
    let accountId: string | null = null;
    let shopId: string | null = null;
    if (dto.action === BankRuleAction.JOURNAL) {
      if (!dto.accountId) throw new BadRequestException('Choose the account the journal goes to');
      const account = await this.prisma.glAccount.findFirst({
        where: { id: dto.accountId, companyId },
        select: { id: true, code: true, name: true, rootType: true, accountType: true, isGroup: true, isActive: true, isFrozen: true },
      });
      if (!account) throw new NotFoundException('Account not found');
      const label = `${account.code} ${account.name}`;
      if (account.isGroup) throw new BadRequestException(`${label} is a group; choose an account under it`);
      if (!account.isActive || account.isFrozen) throw new BadRequestException(`${label} is inactive or frozen`);
      if (account.accountType === GlAccountType.RECEIVABLE || account.accountType === GlAccountType.PAYABLE) {
        throw new BadRequestException(`${label} needs a customer or supplier on each line: record a receipt or payment instead`);
      }
      if (bank && account.id === bank.glAccountId) throw new BadRequestException("Choose the account on the other side of the bank's ledger");
      if (accountNeedsShop(account) && !dto.shopId && !bank?.shopId) throw new BadRequestException(`${label} needs a shop: choose one for the rule`);
      accountId = account.id;
      shopId = dto.shopId ?? null;
    }
    return {
      name: dto.name.trim(),
      bankAccountId: conditions.bankAccountId,
      priority: dto.priority ?? 100,
      isActive: dto.isActive ?? true,
      side: conditions.side,
      matchText: ruleTerms(conditions.matchText).join(', '),
      amountMin: conditions.amountMin,
      amountMax: conditions.amountMax,
      action: dto.action,
      accountId,
      shopId,
      remarks: dto.action === BankRuleAction.JOURNAL ? dto.remarks?.trim() || null : null,
    };
  }
}
