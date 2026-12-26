import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { AccountingBooksStatus, type GlAccount, GlVoucherType, Prisma } from '@prisma/client';
import {
  type AccountRow, type BooksAccount, type BooksProblem, type Chosen, LINE_NAMES, type MoneyAccounts, type MoneyMove, type PayrollLine, type PayrollPort, type RowGroup, rowOf, type RunApprovedFact, type Settled,
} from '../../../common/ledger-port/payroll-port';
import { accountsToMake, type ChartAccount, loadChart, makePayrollAccounts } from '../chart/payroll-accounts';
import { LedgerPostingService, toLedgerHttpError } from '../ledger/ledger-posting.service';
import { liveVoucher } from '../ledger/voucher-lookup';
import { REPOST_PREFIX, type VoucherLine } from './document-voucher.service';
import { isCost, mergedInto, moneyLines, resolveAccounts, rowsAndChoices, runLines } from './payroll-voucher-lines';

type Tx = Prisma.TransactionClient;
const RUN = 'PAYROLL_RUN';
/** The names that a way of paying can have among the modes of payment. */
const MODES = { BANK: ['bank', 'bank transfer', 'neft'], UPI: ['upi'], CHEQUE: ['cheque'], CASH: ['cash'] } as const;

/**
 * The books' side of `PAYROLL_PORT`: turns what payroll says into an entry and posts it in the caller's transaction. What the books refuse
 * is thrown, so the step of payroll is not saved either. No text of an entry holds a name, a number of a person, or whose run it is.
 */
@Injectable()
export class PayrollLedgerAdapter implements PayrollPort {
  constructor(private readonly ledger: LedgerPostingService) {}

  async books(db: Tx, companyId: string): Promise<{ startsOn: Date } | null> {
    const settings = await db.accountingSettings.findUnique({ where: { companyId }, select: { status: true, booksStartDate: true } });
    return settings?.status === AccountingBooksStatus.ACTIVE && settings.booksStartDate ? { startsOn: settings.booksStartDate } : null;
  }

  makeAccounts(tx: Tx, companyId: string, userId: string): Promise<void> {
    return makePayrollAccounts(tx, companyId, userId);
  }

  async accountRows(db: Tx, companyId: string, chosen: Chosen): Promise<{ rows: AccountRow[]; choices: Record<RowGroup, BooksAccount[]> }> {
    const { chart, currency } = await this.chart(db, companyId);
    return rowsAndChoices(chart, accountsToMake(chart), chosen, currency);
  }

  async moneyAccounts(db: Tx, companyId: string): Promise<MoneyAccounts> {
    const { chart, currency } = await this.chart(db, companyId);
    const usable = chart.filter((account) => !account.isGroup && account.isActive && !account.isFrozen && (account.currency === null || account.currency === currency) && kindOf(account));
    const modes = await db.modeOfPayment.findMany({ where: { companyId, isActive: true, accountId: { in: usable.map(({ id }) => id) } }, orderBy: { name: 'asc' }, select: { name: true, accountId: true } });
    const suggested = (how: keyof typeof MODES) => {
      const kind = how === 'CASH' ? 'CASH' : 'BANK';
      const names: readonly string[] = MODES[how];
      const ofKind = usable.filter((account) => kindOf(account) === kind);
      const mode = modes.find(({ name, accountId }) => names.includes(name.trim().toLowerCase()) && ofKind.some(({ id }) => id === accountId));
      const first = kind === 'CASH' ? ofKind.find(({ templateKey }) => templateKey === 'cash') : ofKind.find(({ rootType }) => rootType === 'ASSET');
      return mode?.accountId ?? first?.id;
    };
    return {
      accounts: usable.map((account) => ({ id: account.id, name: `${account.code} ${account.name}`, kind: kindOf(account)! })),
      suggested: { BANK: suggested('BANK'), UPI: suggested('UPI'), CHEQUE: suggested('CHEQUE'), CASH: suggested('CASH') },
    };
  }

  async accountNow(db: Tx, companyId: string, id: string): Promise<BooksAccount> {
    const { chart } = await this.chart(db, companyId);
    const now = mergedInto(chart, id);
    const account = chart.find((one) => one.id === now);
    if (!account) throw new InternalServerErrorException('An account of payroll is not in the chart');
    return { id: now, name: `${account.code} ${account.name}` };
  }

  async problems(db: Tx, { companyId, day, rows, chosen }: { companyId: string; day: Date; rows: (PayrollLine | string)[]; chosen: Chosen }): Promise<BooksProblem[]> {
    const period = await db.accountingPeriod.findFirst({ where: { companyId, startDate: { lte: day }, endDate: { gte: day } }, select: { status: true } });
    const month = day.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const problems: BooksProblem[] = period?.status === 'OPEN' ? [] : [{ code: 'PERIOD_CLOSED', day, period: period && month, state: period ? (period.status as 'LOCKED' | 'CLOSED') : 'NONE' }];
    if (!rows.length) return problems;
    const accountOf = await this.resolver(db, companyId, chosen);
    const names = rows.filter((row) => !accountOf(row)).map((row) => chosen.parts[row]?.name ?? LINE_NAMES[row as PayrollLine]);
    return names.length ? [...problems, { code: 'NO_ACCOUNT', names }] : problems;
  }

  async onRunApproved(tx: Tx, { companyId, userId, runId, entryNo, day, month, amounts, chosen }: RunApprovedFact): Promise<boolean> {
    if (!amounts.length) return false;
    await this.makeAccounts(tx, companyId, userId);
    const lines = runLines(amounts, await this.accountOf(tx, companyId, chosen));
    if (!lines.length) return false;
    await this.post(tx, {
      companyId, userId, day, lines, sourceType: RUN, sourceId: runId, sourceEvent: entryNo === 0 ? 'POST' : `${REPOST_PREFIX}${entryNo}`,
      reference: `Payroll ${day.toISOString().slice(0, 7)}`, description: `Salaries for ${month}`,
    });
    return true;
  }

  onRunSentBack(tx: Tx, { companyId, userId, runId }: { companyId: string; userId: string; runId: string }): Promise<void> {
    return this.turnRound(tx, { companyId, userId, sourceType: RUN, sourceId: runId });
  }

  async onMoneyMoved(tx: Tx, moves: MoneyMove[], chosen: Chosen): Promise<void> {
    const [first] = moves;
    if (!first) return;
    await this.makeAccounts(tx, first.companyId, first.userId);
    const accountOf = await this.accountOf(tx, first.companyId, chosen);
    for (const move of moves) {
      const { companyId, userId, source: sourceType, id: sourceId, day, reference, text: description } = move;
      if (await liveVoucher(tx, companyId, sourceType, sourceId)) throw new InternalServerErrorException('This payment of payroll stands in the books already');
      // One that was turned round used up its event.
      const before = await tx.glVoucher.count({ where: { companyId, sourceType, sourceId, reversesVoucherId: null } });
      await this.post(tx, { companyId, userId, day, lines: moneyLines(move, accountOf), sourceType, sourceId, sourceEvent: before === 0 ? 'POST' : `${REPOST_PREFIX}${before}`, reference, description });
    }
  }

  async hasMoneyEntry(db: Tx, { companyId, source, id }: { companyId: string; source: MoneyMove['source']; id: string }): Promise<boolean> {
    return (await liveVoucher(db, companyId, source, id)) !== null;
  }

  async onSettled(tx: Tx, { day, today, chosen, amounts, ...ask }: Settled): Promise<BooksProblem[]> {
    const { companyId, userId, source, id } = ask;
    const live = await liveVoucher(tx, companyId, source, id);
    const stands = live ? await tx.glVoucher.findUniqueOrThrow({
      where: { id: live.id }, select: { postingDate: true, entries: { select: { shopId: true, debit: true, credit: true, account: { select: { rootType: true } } } } },
    }) : null;
    const before = (stands?.entries ?? []).map(({ shopId, debit, credit, account }) => ({ isCost: account.rootType === 'EXPENSE', shopId: shopId ?? '', amount: new Prisma.Decimal(debit).minus(credit) }));
    if (sidesOf(before) === sidesOf(amounts.map(({ line, shopId, amount }) => ({ isCost: isCost(line), shopId, amount })))) return [];

    const openDay = async (wanted: Date) => ((await this.problems(tx, { companyId, day: wanted, rows: [], chosen })).length ? today : wanted);
    const [undoneOn, madeOn] = [stands && (await openDay(stands.postingDate)), amounts.length ? await openDay(day) : null];
    const hasCost = before.some((one) => one.isCost) || amounts.some(({ line }) => isCost(line));
    const rows: PayrollLine[] = hasCost ? ['EMPLOYER_PF', 'PF'] : ['PF'];
    for (const one of [undoneOn, madeOn]) {
      const problems = one ? await this.problems(tx, { companyId, day: one, rows, chosen }) : [];
      if (problems.length) return problems;
    }
    if (undoneOn) await this.onMoneyUndone(tx, { companyId, userId, source, id, day: undoneOn });
    if (madeOn) await this.onMoneyMoved(tx, [{ ...ask, amounts, day: madeOn, out: true, accountId: '', shopId: amounts[0].shopId }], chosen);
    return [];
  }

  onMoneyUndone(tx: Tx, { companyId, userId, source, id, day }: { companyId: string; userId: string; source: MoneyMove['source']; id: string; day: Date }): Promise<void> {
    return this.turnRound(tx, { companyId, userId, sourceType: source, sourceId: id, day });
  }

  private async chart(db: Tx, companyId: string) {
    const settings = await db.accountingSettings.findUnique({ where: { companyId }, select: { baseCurrency: true } });
    return { chart: await loadChart(db, companyId), currency: settings?.baseCurrency ?? 'INR' };
  }

  /** An account that can still be made counts as there, because the start and the first entry make it. */
  private async resolver(db: Tx, companyId: string, chosen: Chosen): Promise<(row: PayrollLine | string) => ChartAccount | null> {
    const { chart, currency } = await this.chart(db, companyId);
    return resolveAccounts([...chart, ...accountsToMake(chart)], chosen, currency);
  }

  /** For an entry. Payroll has asked for every row before, so a row without an account is a fault of ours. */
  private async accountOf(tx: Tx, companyId: string, chosen: Chosen) {
    const resolve = await this.resolver(tx, companyId, chosen);
    return (one: Parameters<typeof rowOf>[0]) => {
      const id = resolve(rowOf(one, chosen.parts))?.id;
      if (!id) throw new InternalServerErrorException(`No account in the books for ${LINE_NAMES[one.line]}`);
      return id;
    };
  }

  private async post(tx: Tx, { userId, day, lines, ...entry }: { companyId: string; userId: string; day: Date; lines: VoucherLine[]; sourceType: string; sourceId: string; sourceEvent: string; reference: string; description: string }): Promise<void> {
    const { replayed } = await this.asked(() => this.ledger.post(tx, {
      ...entry, voucherType: GlVoucherType.SYSTEM, postingDate: day, createdById: userId,
      lines: lines.map(({ accountId, shopId, amount }) => ({ accountId: accountId!, shopId, ...(amount.gt(0) ? { debit: amount } : { credit: amount.negated() }) })),
    }));
    // The one that is there can be turned round already, so it is no success.
    if (replayed) throw new InternalServerErrorException('This entry of payroll was made before');
  }

  /** Turns the entry that stands round, on its own day or on another one. Without an entry nothing. */
  private async turnRound(tx: Tx, { companyId, userId, sourceType, sourceId, day }: { companyId: string; userId: string; sourceType: string; sourceId: string; day?: Date }): Promise<void> {
    const live = await liveVoucher(tx, companyId, sourceType, sourceId);
    if (!live) return;
    // An account that was merged since takes no entries: what stood on it stands on the one it went into.
    const { chart } = await this.chart(tx, companyId);
    const { postingDate } = await tx.glVoucher.findUniqueOrThrow({ where: { id: live.id }, select: { postingDate: true } });
    await this.asked(() => this.ledger.reverse(tx, { companyId, voucherId: live.id, postingDate: day ?? postingDate, createdById: userId, accountOf: (id) => mergedInto(chart, id) }));
  }

  private async asked<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error: unknown) {
      throw toLedgerHttpError(error);
    }
  }
}

/** What an entry says, whichever accounts it stands on: these can be chosen anew, and then the old entry stays where it is. */
function sidesOf(amounts: readonly { isCost: boolean; shopId: string; amount: Prisma.Decimal }[]): string {
  const sums = new Map<string, Prisma.Decimal>();
  for (const { isCost: cost, shopId, amount } of amounts) sums.set(`${cost} ${shopId}`, (sums.get(`${cost} ${shopId}`) ?? new Prisma.Decimal(0)).plus(amount));
  return [...sums].filter(([, amount]) => !amount.isZero()).map(([side, amount]) => `${side} ${amount.toFixed(2)}`).sort().join();
}
const kindOf = ({ accountType }: Pick<GlAccount, 'accountType'>) => (accountType === 'BANK' || accountType === 'CASH' ? accountType : null);
