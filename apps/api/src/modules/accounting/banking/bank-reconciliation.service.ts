import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, BankMatchMethod, BankTransactionStatus, JournalEntryStatus, JournalEntryType, Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { clampTake } from '../../../common/utils/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { JournalEntryService } from '../journals/journal-entry.service';
import { type ClearanceRow, clearanceTotals } from './bank-clearance';
import { AUTO_WINDOW, autoMatchPairs, type MatchEntry, type MatchLine, SUGGEST_WINDOW, suggestMatches } from './bank-matching';

const ZERO = new Prisma.Decimal(0);
const DAY_MS = 24 * 60 * 60 * 1000;
const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const sum = (values: Prisma.Decimal[]) => values.reduce((a, b) => a.add(b), ZERO);
const dateOnly = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00.000Z`);
const p2002 = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

const entrySelect = {
  id: true,
  debit: true,
  credit: true,
  postingDate: true,
  remarks: true,
  voucher: { select: { id: true, reference: true, description: true, sourceType: true, sourceId: true } },
} as const;
type EntryRow = Prisma.GlEntryGetPayload<{ select: typeof entrySelect }>;
/** The rule that recorded a line as a journal or set it aside. */
const ruleSelect = { id: true, name: true } as const;

/** Each posting's document's own reference (the cheque or UTR number given), by source document id. */
type References = Map<string, string>;

/** A posting as the reconciliation shows it: money in (debit) or out (credit) of the bank ledger. */
const posting = (e: EntryRow, refs: References) => ({
  id: e.id,
  side: (D(e.debit).gt(0) ? 'IN' : 'OUT') as 'IN' | 'OUT',
  amount: (D(e.debit).gt(0) ? D(e.debit) : D(e.credit)).toFixed(2),
  postingDate: e.postingDate,
  reference: e.voucher.reference,
  outsideReference: refs.get(e.voucher.sourceId) ?? null,
  description: e.voucher.description ?? e.remarks,
  sourceType: e.voucher.sourceType,
  sourceId: e.voucher.sourceId,
});
const asMatchEntry = (e: EntryRow, refs: References): MatchEntry => ({
  id: e.id,
  side: D(e.debit).gt(0) ? 'IN' : 'OUT',
  amount: D(e.debit).gt(0) ? D(e.debit) : D(e.credit),
  date: e.postingDate,
  reference: e.voucher.reference,
  otherReference: refs.get(e.voucher.sourceId) ?? null,
  text: `${e.voucher.description ?? ''} ${e.remarks ?? ''}`,
});
const lineSide = (t: { deposit: Prisma.Decimal.Value }) => (D(t.deposit).gt(0) ? 'IN' : 'OUT') as 'IN' | 'OUT';
const lineAmount = (t: { deposit: Prisma.Decimal.Value; withdrawal: Prisma.Decimal.Value }) => (D(t.deposit).gt(0) ? D(t.deposit) : D(t.withdrawal));

/**
 * Bank reconciliation (accounting roadmap slice 5.2a): statement lines matched to the postings on their bank account's
 * ledger (receipts, payments, journals), each posting clearing once and a line taking one or several postings up to
 * its amount. Matching is by hand (with suggestions), by the automatic matcher (one posting of the amount and dates, or
 * one named by reference), or by recording a bank-only line (charges, interest) as a journal. Lines can be set aside,
 * and postings from before statements were imported cleared by hand. The reconciliation statement takes the ledger's
 * balance on a date, the postings the bank had not cleared by then, and the statement's balance, and shows what is left.
 */
@Injectable()
export class BankReconciliationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly journals: JournalEntryService,
    private readonly audit: AuditService,
  ) {}

  /** A bank account's statement lines with what each is matched to and what is left of it, newest first. */
  async lines(companyId: string, accountId: string, query: { status?: BankTransactionStatus; from?: string; to?: string; take?: number }) {
    await this.account(companyId, accountId);
    const found = await this.prisma.bankTransaction.findMany({
      where: {
        companyId,
        bankAccountId: accountId,
        ...(query.status ? { status: query.status } : {}),
        ...(query.from || query.to ? { txnDate: { ...(query.from ? { gte: new Date(`${query.from.slice(0, 10)}T00:00:00.000Z`) } : {}), ...(query.to ? { lte: new Date(`${query.to.slice(0, 10)}T00:00:00.000Z`) } : {}) } } : {}),
      },
      orderBy: [{ txnDate: 'desc' }, { seq: 'desc' }],
      take: clampTake(query.take ?? 200),
      include: { rule: { select: ruleSelect }, matches: { orderBy: { createdAt: 'asc' }, include: { glEntry: { select: entrySelect } } } },
    });
    const refs = await this.outsideReferences(found.flatMap((r) => r.matches.map((m) => m.glEntry)));
    return found.map((r) => this.describeLine(r, refs));
  }

  /** Postings the line could be matched to, best first. */
  async suggestions(companyId: string, transactionId: string) {
    const line = await this.line(companyId, transactionId);
    if (line.status !== BankTransactionStatus.UNRECONCILED) return [];
    const remaining = D(line.remaining);
    const date = line.txnDate;
    const entries = await this.openEntries(companyId, line.glAccountId, new Date(date.getTime() - SUGGEST_WINDOW.before * DAY_MS), new Date(date.getTime() + SUGGEST_WINDOW.after * DAY_MS), line.side);
    const refs = await this.outsideReferences(entries);
    const byId = new Map(entries.map((e) => [e.id, e]));
    return suggestMatches({ id: line.id, side: line.side, amount: remaining, date, text: line.description, reference: line.reference }, entries.map((e) => asMatchEntry(e, refs))).map((s) => ({
      ...posting(byId.get(s.id)!, refs),
      exact: s.exact,
      referenceHit: s.referenceHit,
    }));
  }

  /** Matches postings to a line; the line is reconciled once they come to its amount. No user: the nightly run. */
  async match(user: RequestUser | null, companyId: string, transactionId: string, glEntryIds: string[], method: BankMatchMethod = BankMatchMethod.MANUAL) {
    const ids = [...new Set(glEntryIds)];
    if (!ids.length) throw new BadRequestException('Choose the postings to match');
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM bank_transactions WHERE id = ${transactionId}::uuid FOR UPDATE`;
        const txn = await tx.bankTransaction.findFirst({
          where: { id: transactionId, companyId },
          include: { bankAccount: { select: { id: true, glAccountId: true } }, matches: { select: { amount: true } } },
        });
        if (!txn) throw new NotFoundException('Statement line not found');
        if (txn.status === BankTransactionStatus.IGNORED) throw new BadRequestException('The line is set aside; bring it back first');
        if (txn.status === BankTransactionStatus.RECONCILED) throw new BadRequestException('The line is already reconciled; unmatch it first');
        const side = lineSide(txn);
        const amount = lineAmount(txn);
        const entries = await tx.glEntry.findMany({ where: { id: { in: ids }, companyId }, select: { id: true, accountId: true, debit: true, credit: true, bankMatch: { select: { id: true } } } });
        if (entries.length !== ids.length) throw new NotFoundException('Posting not found');
        for (const e of entries) {
          if (e.accountId !== txn.bankAccount.glAccountId) throw new BadRequestException("A posting is not on this bank account's ledger");
          if ((side === 'IN') !== D(e.debit).gt(0)) throw new BadRequestException('Money in matches a debit to the bank (a receipt); money out a credit (a payment)');
          if (e.bankMatch) throw new ConflictException('A posting is already cleared');
        }
        const already = sum(txn.matches.map((m) => D(m.amount)));
        const adding = sum(entries.map((e) => (side === 'IN' ? D(e.debit) : D(e.credit))));
        if (already.add(adding).gt(amount)) {
          throw new BadRequestException(`The postings come to ${adding.toFixed(2)}, more than the ${amount.sub(already).toFixed(2)} left of the line`);
        }
        await tx.bankReconciliationMatch.createMany({
          data: entries.map((e) => ({
            companyId,
            bankAccountId: txn.bankAccountId,
            bankTransactionId: txn.id,
            glEntryId: e.id,
            amount: side === 'IN' ? D(e.debit) : D(e.credit),
            clearedOn: txn.txnDate,
            method,
            createdById: user?.id ?? null,
          })),
        });
        if (already.add(adding).eq(amount)) await tx.bankTransaction.update({ where: { id: txn.id }, data: { status: BankTransactionStatus.RECONCILED } });
      });
    } catch (error) {
      if (p2002(error)) throw new ConflictException('A posting is already cleared');
      throw error;
    }
    if (user && method !== BankMatchMethod.AUTO) {
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'BANK_TRANSACTION', entityId: transactionId, newValues: { matched: ids, method } });
    }
    return this.line(companyId, transactionId);
  }

  /** Takes a line's matches away; it is unreconciled again. */
  async unmatch(user: RequestUser, companyId: string, transactionId: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM bank_transactions WHERE id = ${transactionId}::uuid FOR UPDATE`;
      const txn = await tx.bankTransaction.findFirst({ where: { id: transactionId, companyId }, select: { id: true, status: true } });
      if (!txn) throw new NotFoundException('Statement line not found');
      await tx.bankReconciliationMatch.deleteMany({ where: { bankTransactionId: txn.id } });
      // A rule's journal stays posted (a posting to match again, or to cancel); the line no longer belongs to the rule.
      await tx.bankTransaction.update({ where: { id: txn.id }, data: { status: txn.status === BankTransactionStatus.RECONCILED ? BankTransactionStatus.UNRECONCILED : txn.status, ruleId: null } });
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'BANK_TRANSACTION', entityId: transactionId, newValues: { unmatched: true } });
    return this.line(companyId, transactionId);
  }

  /** Sets a line aside (not to be matched: a duplicate, or nothing the books record), or brings it back. */
  async setIgnored(user: RequestUser, companyId: string, transactionId: string, ignored: boolean, ruleId?: string) {
    const line = await this.line(companyId, transactionId);
    if (ignored) {
      if (line.status !== BankTransactionStatus.UNRECONCILED || line.matches.length) throw new BadRequestException('Only a line with nothing matched can be set aside');
    } else if (line.status !== BankTransactionStatus.IGNORED) {
      throw new BadRequestException('The line is not set aside');
    }
    const moved = await this.prisma.bankTransaction.updateMany({
      where: { id: transactionId, status: ignored ? BankTransactionStatus.UNRECONCILED : BankTransactionStatus.IGNORED },
      data: { status: ignored ? BankTransactionStatus.IGNORED : BankTransactionStatus.UNRECONCILED, ruleId: ignored ? (ruleId ?? null) : null },
    });
    if (moved.count !== 1) throw new ConflictException('The line changed meanwhile; refresh');
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'BANK_TRANSACTION', entityId: transactionId, newValues: { ignored, ...(ruleId ? { ruleId } : {}) } });
    return this.line(companyId, transactionId);
  }

  /**
   * Records a bank-only line (charges, interest, a transfer the books lack) as a bank journal against an account, dated
   * the line's date, and matches it. A journal that needs approval is left with its approver, unmatched.
   */
  async recordJournal(
    user: RequestUser,
    companyId: string,
    transactionId: string,
    dto: { accountId: string; shopId?: string; remarks?: string; approverId?: string },
    by: { method?: BankMatchMethod; ruleId?: string } = {},
  ) {
    const line = await this.line(companyId, transactionId);
    if (line.status !== BankTransactionStatus.UNRECONCILED || line.matches.length) throw new BadRequestException('Only a line with nothing matched can be recorded as a journal');
    if (dto.accountId === line.glAccountId) throw new BadRequestException("Choose the account on the other side of the bank's ledger");
    const amount = Number(line.amount);
    const shopId = dto.shopId ?? line.bankAccountShopId ?? undefined;
    const bankSide = line.side === 'IN' ? { accountId: line.glAccountId, debit: amount } : { accountId: line.glAccountId, credit: amount };
    const otherSide = line.side === 'IN' ? { accountId: dto.accountId, credit: amount, shopId } : { accountId: dto.accountId, debit: amount, shopId };
    const draft = await this.journals.create(user, companyId, {
      entryType: JournalEntryType.BANK,
      postingDate: iso(line.txnDate),
      reference: line.reference?.slice(0, 100) ?? undefined,
      remarks: (dto.remarks?.trim() || line.description || 'Bank statement line').slice(0, 1000),
      lines: line.side === 'IN' ? [bankSide, otherSide] : [otherSide, bankSide],
    });
    let entry: Awaited<ReturnType<JournalEntryService['submit']>>;
    try {
      entry = await this.journals.submit(user, companyId, draft.id, { approverId: dto.approverId });
    } catch (error) {
      await this.journals.remove(user, companyId, draft.id).catch(() => undefined);
      throw error;
    }
    const journal = { id: entry.id, entryNumber: entry.entryNumber, status: entry.status };
    if (entry.status !== JournalEntryStatus.POSTED || !entry.voucherId) return { journal, matched: false, line: await this.line(companyId, transactionId) };
    const bankEntry = await this.prisma.glEntry.findFirst({ where: { voucherId: entry.voucherId, accountId: line.glAccountId }, select: { id: true } });
    if (!bankEntry) return { journal, matched: false, line: await this.line(companyId, transactionId) };
    const line_ = await this.match(user, companyId, transactionId, [bankEntry.id], by.method ?? BankMatchMethod.MANUAL);
    if (!by.ruleId) return { journal, matched: true, line: line_ };
    await this.prisma.bankTransaction.update({ where: { id: transactionId }, data: { ruleId: by.ruleId } });
    return { journal, matched: true, line: await this.line(companyId, transactionId) };
  }

  /**
   * Matches what matches beyond doubt: each unmatched line to the one posting of its amount and side within the dates,
   * or to the one it names by reference. Returns how many lines it matched.
   */
  async autoMatch(user: RequestUser | null, companyId: string, accountId: string): Promise<{ matched: number }> {
    const account = await this.account(companyId, accountId);
    const txns = await this.prisma.bankTransaction.findMany({
      where: { companyId, bankAccountId: accountId, status: BankTransactionStatus.UNRECONCILED, matches: { none: {} } },
      select: { id: true, txnDate: true, deposit: true, withdrawal: true, description: true, reference: true },
      orderBy: [{ txnDate: 'asc' }, { seq: 'asc' }],
      take: 2000,
    });
    if (!txns.length) return { matched: 0 };
    const times = txns.map((t) => t.txnDate.getTime());
    const entries = await this.openEntries(companyId, account.glAccountId, new Date(Math.min(...times) - AUTO_WINDOW.before * DAY_MS), new Date(Math.max(...times) + AUTO_WINDOW.after * DAY_MS));
    const lines: MatchLine[] = txns.map((t) => ({ id: t.id, side: lineSide(t), amount: lineAmount(t), date: t.txnDate, text: t.description, reference: t.reference }));
    const refs = await this.outsideReferences(entries);
    let matched = 0;
    for (const pair of autoMatchPairs(lines, entries.map((e) => asMatchEntry(e, refs)))) {
      try {
        await this.match(user, companyId, pair.lineId, [pair.entryId], BankMatchMethod.AUTO);
        matched += 1;
      } catch {
        // Matched meanwhile by someone else: leave it.
      }
    }
    if (matched) {
      const entry = { action: AuditAction.UPDATE, entityType: 'BANK_ACCOUNT', entityId: accountId, newValues: { autoMatched: matched } };
      if (user) await this.audit.logTenant(user, entry);
      else await this.audit.log({ ...entry, companyId, userId: null, newValues: { autoMatched: matched, by: 'nightly run' } });
    }
    return { matched };
  }

  /** The nightly run: matches what matches beyond doubt on each active bank account with lines to reconcile. */
  async autoMatchAll(companyId: string) {
    const accounts = await this.prisma.companyBankAccount.findMany({
      where: { companyId, isActive: true, transactions: { some: { status: BankTransactionStatus.UNRECONCILED } } },
      select: { id: true },
    });
    let matched = 0;
    for (const a of accounts) matched += (await this.autoMatch(null, companyId, a.id)).matched;
    return { accounts: accounts.length, matched };
  }

  /**
   * Whether the books hold an uncleared posting of the line's exact amount and side around its date. Rules leave such
   * a line alone: the books may already have it, under a reference the bank does not show.
   */
  async hasOpenPostingLike(companyId: string, glAccountId: string, line: { side: 'IN' | 'OUT'; amount: Prisma.Decimal; txnDate: Date }) {
    const found = await this.prisma.glEntry.findFirst({
      where: {
        companyId,
        accountId: glAccountId,
        postingDate: { gte: new Date(line.txnDate.getTime() - SUGGEST_WINDOW.before * DAY_MS), lte: new Date(line.txnDate.getTime() + SUGGEST_WINDOW.after * DAY_MS) },
        bankMatch: { is: null },
        ...(line.side === 'IN' ? { debit: line.amount } : { credit: line.amount }),
      },
      select: { id: true },
    });
    return Boolean(found);
  }

  /** Clears postings without a statement line (an opening balance, or postings from before statements were imported). */
  async clear(user: RequestUser, companyId: string, accountId: string, dto: { glEntryIds: string[]; clearedOn: string }) {
    const account = await this.account(companyId, accountId);
    const ids = [...new Set(dto.glEntryIds)];
    if (!ids.length) throw new BadRequestException('Choose the postings to clear');
    const clearedOn = new Date(`${dto.clearedOn.slice(0, 10)}T00:00:00.000Z`);
    const entries = await this.prisma.glEntry.findMany({ where: { id: { in: ids }, companyId }, select: { id: true, accountId: true, debit: true, credit: true, postingDate: true, bankMatch: { select: { id: true } } } });
    if (entries.length !== ids.length) throw new NotFoundException('Posting not found');
    for (const e of entries) {
      if (e.accountId !== account.glAccountId) throw new BadRequestException("A posting is not on this bank account's ledger");
      if (e.bankMatch) throw new ConflictException('A posting is already cleared');
      if (clearedOn < e.postingDate) throw new BadRequestException('A posting cannot clear before it is dated');
    }
    try {
      await this.prisma.bankReconciliationMatch.createMany({
        data: entries.map((e) => ({ companyId, bankAccountId: accountId, bankTransactionId: null, glEntryId: e.id, amount: D(e.debit).gt(0) ? D(e.debit) : D(e.credit), clearedOn, method: BankMatchMethod.CLEARED, createdById: user.id })),
      });
    } catch (error) {
      if (p2002(error)) throw new ConflictException('A posting is already cleared');
      throw error;
    }
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'BANK_ACCOUNT', entityId: accountId, newValues: { clearedByHand: ids, clearedOn: dto.clearedOn } });
    return { cleared: entries.length };
  }

  /** Postings cleared by hand (without a statement line), latest cleared first. */
  async clearedByHand(companyId: string, accountId: string, take = 200) {
    await this.account(companyId, accountId);
    const rows = await this.prisma.bankReconciliationMatch.findMany({
      where: { companyId, bankAccountId: accountId, bankTransactionId: null, method: BankMatchMethod.CLEARED },
      orderBy: [{ clearedOn: 'desc' }, { createdAt: 'desc' }],
      take: clampTake(take),
      include: { glEntry: { select: entrySelect } },
    });
    const refs = await this.outsideReferences(rows.map((r) => r.glEntry));
    return rows.map((r) => ({ id: r.id, clearedOn: r.clearedOn, amount: D(r.amount).toFixed(2), posting: posting(r.glEntry, refs) }));
  }

  /** Takes back postings cleared by hand. */
  async unclear(user: RequestUser, companyId: string, accountId: string, dto: { glEntryIds: string[] }) {
    await this.account(companyId, accountId);
    const { count } = await this.prisma.bankReconciliationMatch.deleteMany({ where: { companyId, bankAccountId: accountId, glEntryId: { in: dto.glEntryIds }, bankTransactionId: null, method: BankMatchMethod.CLEARED } });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'BANK_ACCOUNT', entityId: accountId, newValues: { unclearedByHand: dto.glEntryIds } });
    return { uncleared: count };
  }

  /**
   * The bank reconciliation statement on a date (today by default): the ledger's balance; less the deposits and plus the
   * payments the bank had not cleared by then, giving the balance the bank should show; against the statement's last
   * balance on or before the date, with what the bank shows that the books do not (unmatched lines) and the lines set
   * aside. What is left unexplained should be nothing.
   */
  async statement(companyId: string, accountId: string, asOfRaw?: string) {
    const account = await this.account(companyId, accountId);
    const asOf = asOfRaw ? new Date(`${asOfRaw.slice(0, 10)}T00:00:00.000Z`) : await this.today(companyId);
    const ledger = { companyId, accountId: account.glAccountId, postingDate: { lte: asOf } };
    const uncleared: Prisma.GlEntryWhereInput = { ...ledger, OR: [{ bankMatch: { is: null } }, { bankMatch: { clearedOn: { gt: asOf } } }] };
    const [book, depositTotals, paymentTotals, deposits, payments, statementLine, lines, ignored] = await Promise.all([
      this.prisma.glEntry.aggregate({ where: ledger, _sum: { debit: true, credit: true } }),
      this.prisma.glEntry.aggregate({ where: { ...uncleared, debit: { gt: 0 } }, _sum: { debit: true }, _count: { _all: true } }),
      this.prisma.glEntry.aggregate({ where: { ...uncleared, credit: { gt: 0 } }, _sum: { credit: true }, _count: { _all: true } }),
      this.prisma.glEntry.findMany({ where: { ...uncleared, debit: { gt: 0 } }, select: entrySelect, orderBy: [{ postingDate: 'asc' }, { seq: 'asc' }], take: 500 }),
      this.prisma.glEntry.findMany({ where: { ...uncleared, credit: { gt: 0 } }, select: entrySelect, orderBy: [{ postingDate: 'asc' }, { seq: 'asc' }], take: 500 }),
      this.prisma.bankTransaction.findFirst({ where: { companyId, bankAccountId: accountId, txnDate: { lte: asOf }, balance: { not: null } }, orderBy: [{ txnDate: 'desc' }, { seq: 'desc' }], select: { txnDate: true, balance: true } }),
      // Lines the bank shows by then that the books do not (yet): unreconciled ones, and ones matched to later postings.
      this.prisma.bankTransaction.findMany({
        where: {
          companyId,
          bankAccountId: accountId,
          txnDate: { lte: asOf },
          OR: [{ status: BankTransactionStatus.UNRECONCILED }, { status: BankTransactionStatus.RECONCILED, matches: { some: { glEntry: { postingDate: { gt: asOf } } } } }],
        },
        orderBy: [{ txnDate: 'asc' }, { seq: 'asc' }],
        take: 1000,
        include: { matches: { select: { amount: true, glEntry: { select: { postingDate: true } } } } },
      }),
      this.prisma.bankTransaction.findMany({ where: { companyId, bankAccountId: accountId, txnDate: { lte: asOf }, status: BankTransactionStatus.IGNORED }, orderBy: [{ txnDate: 'asc' }, { seq: 'asc' }], take: 1000 }),
    ]);
    const refs = await this.outsideReferences([...deposits, ...payments]);
    const bookBalance = D(book._sum.debit).sub(D(book._sum.credit));
    const unclearedDeposits = D(depositTotals._sum.debit);
    const unclearedPayments = D(paymentTotals._sum.credit);
    const calculated = bookBalance.sub(unclearedDeposits).add(unclearedPayments);
    const bankOnly = lines
      .map((t) => {
        const booked = sum(t.matches.filter((m) => m.glEntry.postingDate <= asOf).map((m) => D(m.amount)));
        const left = lineAmount(t).sub(booked);
        return { id: t.id, txnDate: t.txnDate, description: t.description, reference: t.reference, side: lineSide(t), amount: left.toFixed(2), net: lineSide(t) === 'IN' ? left : left.neg() };
      })
      .filter((t) => !D(t.amount).isZero());
    const bankOnlyNet = sum(bankOnly.map((t) => t.net));
    const ignoredNet = sum(ignored.map((t) => D(t.deposit).sub(D(t.withdrawal))));
    const statementBalance = statementLine?.balance ? D(statementLine.balance) : null;
    const difference = statementBalance ? statementBalance.sub(calculated) : null;
    return {
      asOf: iso(asOf),
      bankAccount: { id: account.id, bankName: account.bankName, accountNumber: account.accountNumber },
      bookBalance: bookBalance.toFixed(2),
      unclearedDeposits: { total: unclearedDeposits.toFixed(2), count: depositTotals._count._all, entries: deposits.map((e) => posting(e, refs)) },
      unclearedPayments: { total: unclearedPayments.toFixed(2), count: paymentTotals._count._all, entries: payments.map((e) => posting(e, refs)) },
      calculatedBankBalance: calculated.toFixed(2),
      statementBalance: statementBalance?.toFixed(2) ?? null,
      statementDate: statementLine ? iso(statementLine.txnDate) : null,
      bankOnly: { net: bankOnlyNet.toFixed(2), count: bankOnly.length, lines: bankOnly.map(({ net: _net, ...t }) => t) },
      ignored: { net: ignoredNet.toFixed(2), count: ignored.length, lines: ignored.map((t) => ({ id: t.id, txnDate: t.txnDate, description: t.description, reference: t.reference, side: lineSide(t), amount: lineAmount(t).toFixed(2) })) },
      difference: difference?.toFixed(2) ?? null,
      unexplained: difference ? difference.sub(bankOnlyNet).sub(ignoredNet).toFixed(2) : null,
    };
  }

  /**
   * The bank clearance summary (ERPNext's Bank Clearance Summary): every posting on the bank account's ledger in the
   * period (this month to date by default), the document it came from, what it was against, and when and how the bank
   * cleared it; cleared ones, uncleared ones, or both.
   */
  async clearance(companyId: string, accountId: string, query: { from?: string; to?: string; status?: 'ALL' | 'CLEARED' | 'UNCLEARED' }) {
    const account = await this.account(companyId, accountId);
    const to = query.to ? dateOnly(query.to) : await this.today(companyId);
    const from = query.from ? dateOnly(query.from) : new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1));
    if (from > to) throw new BadRequestException('The period starts after it ends');
    const status = query.status ?? 'ALL';
    const LIMIT = 5000;
    const found = await this.prisma.glEntry.findMany({
      where: {
        companyId,
        accountId: account.glAccountId,
        postingDate: { gte: from, lte: to },
        ...(status === 'CLEARED' ? { bankMatch: { isNot: null } } : status === 'UNCLEARED' ? { bankMatch: { is: null } } : {}),
      },
      select: { ...entrySelect, bankMatch: { select: { clearedOn: true, method: true } } },
      orderBy: [{ postingDate: 'asc' }, { seq: 'asc' }],
      take: LIMIT + 1,
    });
    const entries = found.slice(0, LIMIT);
    const [refs, against] = await Promise.all([this.outsideReferences(entries), this.againstNames(companyId, account.glAccountId, entries.map((e) => e.voucher.id))]);
    const rows: ClearanceRow[] = entries.map((e) => {
      const p = posting(e, refs);
      const clearedOn = e.bankMatch?.clearedOn ?? null;
      return {
        ...p,
        postingDate: iso(e.postingDate),
        against: against.get(e.voucher.id) ?? null,
        clearedOn: clearedOn ? iso(clearedOn) : null,
        method: e.bankMatch?.method ?? null,
        daysToClear: clearedOn ? Math.round((clearedOn.getTime() - e.postingDate.getTime()) / DAY_MS) : null,
      };
    });
    return {
      bankAccount: { id: account.id, bankName: account.bankName, accountNumber: account.accountNumber },
      period: { from: iso(from), to: iso(to) },
      status,
      rows,
      totals: clearanceTotals(rows),
      truncated: found.length > LIMIT,
    };
  }

  // ---------------------------------------------------------------- helpers

  /** What each voucher was against: the party of its other lines (customer, supplier), else their accounts. */
  private async againstNames(companyId: string, bankGlAccountId: string, voucherIds: string[]): Promise<Map<string, string>> {
    if (!voucherIds.length) return new Map();
    const others = await this.prisma.glEntry.findMany({
      where: { companyId, voucherId: { in: [...new Set(voucherIds)] }, accountId: { not: bankGlAccountId } },
      select: { voucherId: true, partyType: true, partyId: true, account: { select: { code: true, name: true } } },
      orderBy: [{ seq: 'asc' }],
    });
    const ids = (type: string) => [...new Set(others.filter((o) => o.partyType === type && o.partyId).map((o) => o.partyId!))];
    const [customers, suppliers] = await Promise.all([
      ids('CUSTOMER').length ? this.prisma.customer.findMany({ where: { id: { in: ids('CUSTOMER') } }, select: { id: true, customerName: true } }) : [],
      ids('SUPPLIER').length ? this.prisma.supplier.findMany({ where: { id: { in: ids('SUPPLIER') } }, select: { id: true, supplierName: true } }) : [],
    ]);
    const party = new Map<string, string>([...customers.map((c) => [c.id, c.customerName] as const), ...suppliers.map((s) => [s.id, s.supplierName] as const)]);
    const byVoucher = new Map<string, string[]>();
    for (const o of others) {
      const label = (o.partyId && party.get(o.partyId)) || `${o.account.code} ${o.account.name}`;
      const list = byVoucher.get(o.voucherId) ?? [];
      if (!list.includes(label)) list.push(label);
      byVoucher.set(o.voucherId, list);
    }
    return new Map([...byVoucher].map(([id, labels]) => [id, labels.length > 2 ? `${labels.slice(0, 2).join(', ')} +${labels.length - 2} more` : labels.join(', ')]));
  }

  private async account(companyId: string, id: string) {
    const account = await this.prisma.companyBankAccount.findFirst({ where: { id, companyId }, select: { id: true, glAccountId: true, shopId: true, bankName: true, accountNumber: true } });
    if (!account) throw new NotFoundException('Bank account not found');
    return account;
  }

  /** A statement line with its matches, what it comes to and what is left. */
  private async line(companyId: string, transactionId: string) {
    const row = await this.prisma.bankTransaction.findFirst({
      where: { id: transactionId, companyId },
      include: {
        bankAccount: { select: { glAccountId: true, shopId: true } },
        rule: { select: ruleSelect },
        matches: { orderBy: { createdAt: 'asc' }, include: { glEntry: { select: entrySelect } } },
      },
    });
    if (!row) throw new NotFoundException('Statement line not found');
    const refs = await this.outsideReferences(row.matches.map((m) => m.glEntry));
    return { ...this.describeLine(row, refs), glAccountId: row.bankAccount.glAccountId, bankAccountShopId: row.bankAccount.shopId };
  }

  /** The cheque or UTR number each posting's document was given (journal, receipt, supplier payment, payment entry). */
  private async outsideReferences(rows: EntryRow[]): Promise<References> {
    const ids = (type: string) => [...new Set(rows.filter((r) => r.voucher.sourceType === type).map((r) => r.voucher.sourceId))];
    const [journals, receipts, payments, entries] = await Promise.all([
      ids('JOURNAL_ENTRY').length ? this.prisma.journalEntry.findMany({ where: { id: { in: ids('JOURNAL_ENTRY') } }, select: { id: true, reference: true } }) : [],
      ids('PAYMENT_RECEIPT').length ? this.prisma.paymentReceipt.findMany({ where: { id: { in: ids('PAYMENT_RECEIPT') } }, select: { id: true, reference: true } }) : [],
      ids('SUPPLIER_PAYMENT').length ? this.prisma.supplierPayment.findMany({ where: { id: { in: ids('SUPPLIER_PAYMENT') } }, select: { id: true, reference: true } }) : [],
      ids('PAYMENT_ENTRY').length ? this.prisma.paymentEntry.findMany({ where: { id: { in: ids('PAYMENT_ENTRY') } }, select: { id: true, reference: true } }) : [],
    ]);
    return new Map([...journals, ...receipts, ...payments, ...entries].filter((d) => d.reference?.trim()).map((d) => [d.id, d.reference!.trim()]));
  }

  private describeLine(row: Prisma.BankTransactionGetPayload<{ include: { rule: { select: typeof ruleSelect }; matches: { include: { glEntry: { select: typeof entrySelect } } } } }>, refs: References) {
    const amount = lineAmount(row);
    const matched = sum(row.matches.map((m) => D(m.amount)));
    return {
      id: row.id,
      bankAccountId: row.bankAccountId,
      txnDate: row.txnDate,
      valueDate: row.valueDate,
      description: row.description,
      reference: row.reference,
      side: lineSide(row),
      amount: amount.toFixed(2),
      balance: row.balance?.toFixed(2) ?? null,
      status: row.status,
      matched: matched.toFixed(2),
      remaining: amount.sub(matched).toFixed(2),
      rule: row.rule,
      matches: row.matches.map((m) => ({ id: m.id, method: m.method, amount: D(m.amount).toFixed(2), clearedOn: m.clearedOn, posting: posting(m.glEntry, refs) })),
    };
  }

  /** Postings on the ledger within the dates that are not yet cleared, on one side or both. */
  private openEntries(companyId: string, glAccountId: string, from: Date, to: Date, side?: 'IN' | 'OUT') {
    return this.prisma.glEntry.findMany({
      where: { companyId, accountId: glAccountId, postingDate: { gte: from, lte: to }, bankMatch: { is: null }, ...(side === 'IN' ? { debit: { gt: 0 } } : side === 'OUT' ? { credit: { gt: 0 } } : {}) },
      select: entrySelect,
      orderBy: [{ postingDate: 'asc' }, { seq: 'asc' }],
      take: 5000,
    });
  }

  private async today(companyId: string): Promise<Date> {
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
  }
}
