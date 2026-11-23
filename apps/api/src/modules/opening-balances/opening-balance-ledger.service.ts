import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { OpeningBalanceAccountType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export type JournalLineInput = {
  accountType: OpeningBalanceAccountType;
  accountName: string;
  customerId?: string | null;
  supplierId?: string | null;
  debit: Prisma.Decimal | number;
  credit: Prisma.Decimal | number;
};

export type JournalInput = {
  companyId: string;
  shopId: string;
  journalNumber: string;
  entryDate: Date;
  currency: string;
  memo?: string | null;
  importJobId?: string | null;
  sourceRowNumber?: number | null;
  createdBy: string;
  lines: JournalLineInput[];
};

export const EQUITY_ACCOUNT = 'Opening Balance Equity';

const dec = (v: Prisma.Decimal | number) => new Prisma.Decimal(v);

/**
 * The opening balance journal: the only place opening receivables, payables,
 * cash and bank balances are recorded, since the application has no general
 * ledger. Journals are append-only (database triggers refuse UPDATE and DELETE)
 * and balanced (a deferred trigger refuses an unbalanced journal at commit);
 * this service checks both before writing so callers get a clear error.
 */
@Injectable()
export class OpeningBalanceLedgerService {
  constructor(private readonly prisma: PrismaService) {}

  /** Lines for one balance and the equity line that balances it. */
  static withEquity(line: JournalLineInput): JournalLineInput[] {
    const debit = dec(line.debit);
    const credit = dec(line.credit);
    return [line, { accountType: OpeningBalanceAccountType.OPENING_BALANCE_EQUITY, accountName: EQUITY_ACCOUNT, debit: credit, credit: debit }];
  }

  static assertBalanced(lines: JournalLineInput[]) {
    if (lines.length < 2) throw new BadRequestException('A journal needs at least two lines');
    let debit = new Prisma.Decimal(0);
    let credit = new Prisma.Decimal(0);
    for (const line of lines) {
      const d = dec(line.debit);
      const c = dec(line.credit);
      if (d.lt(0) || c.lt(0) || d.gt(0) === c.gt(0)) {
        throw new BadRequestException('Each journal line needs either a positive debit or a positive credit');
      }
      if (d.decimalPlaces() > 2 || c.decimalPlaces() > 2) throw new BadRequestException('Amounts have at most two decimal places');
      debit = debit.add(d);
      credit = credit.add(c);
    }
    if (!debit.eq(credit)) throw new BadRequestException(`The journal does not balance: debit ${debit} and credit ${credit}`);
  }

  /**
   * Posts a journal. Idempotent on (company, journal number): a retry that finds
   * the journal already posted returns it instead of posting it twice.
   */
  async post(tx: Prisma.TransactionClient, input: JournalInput) {
    OpeningBalanceLedgerService.assertBalanced(input.lines);
    const existing = await tx.openingBalanceJournal.findUnique({
      where: { companyId_journalNumber: { companyId: input.companyId, journalNumber: input.journalNumber } },
      include: { lines: true },
    });
    if (existing) return existing;
    return tx.openingBalanceJournal.create({
      data: {
        companyId: input.companyId,
        shopId: input.shopId,
        journalNumber: input.journalNumber,
        entryDate: input.entryDate,
        currency: input.currency,
        memo: input.memo ?? null,
        importJobId: input.importJobId ?? null,
        sourceRowNumber: input.sourceRowNumber ?? null,
        createdBy: input.createdBy,
        lines: {
          create: input.lines.map((line, index) => ({
            companyId: input.companyId,
            lineNumber: index + 1,
            accountType: line.accountType,
            accountName: line.accountName,
            customerId: line.customerId ?? null,
            supplierId: line.supplierId ?? null,
            debit: dec(line.debit),
            credit: dec(line.credit),
          })),
        },
      },
      include: { lines: true },
    });
  }

  /** Posts the mirror image of a journal. A journal can be reversed once. */
  async reverse(tx: Prisma.TransactionClient, args: { companyId: string; journalId: string; createdBy: string; memo: string; entryDate?: Date }) {
    const original = await tx.openingBalanceJournal.findFirst({
      where: { id: args.journalId, companyId: args.companyId },
      include: { lines: { orderBy: { lineNumber: 'asc' } }, reversedBy: { select: { id: true } } },
    });
    if (!original) throw new BadRequestException('Journal not found');
    if (original.reversalOfId) throw new ConflictException({ code: 'JOURNAL_IS_REVERSAL', message: 'A reversing journal cannot itself be reversed' });
    if (original.reversedBy) throw new ConflictException({ code: 'JOURNAL_ALREADY_REVERSED', message: `Journal ${original.journalNumber} is already reversed` });
    const reversal = await tx.openingBalanceJournal.create({
      data: {
        companyId: original.companyId,
        shopId: original.shopId,
        journalNumber: `REV-${original.journalNumber}`,
        entryDate: args.entryDate ?? original.entryDate,
        currency: original.currency,
        memo: args.memo,
        importJobId: original.importJobId,
        sourceRowNumber: original.sourceRowNumber,
        reversalOfId: original.id,
        createdBy: args.createdBy,
        lines: {
          create: original.lines.map((line) => ({
            companyId: original.companyId,
            lineNumber: line.lineNumber,
            accountType: line.accountType,
            accountName: line.accountName,
            customerId: line.customerId,
            supplierId: line.supplierId,
            debit: line.credit,
            credit: line.debit,
          })),
        },
      },
    });
    return reversal;
  }

  /**
   * Balances per account (net of reversals) and the journal totals. `reconciled`
   * is true when total debits equal total credits, which the database guarantees
   * per journal; it is reported so the onboarding verification can show it.
   */
  async summary(companyId: string, shopId?: string, shopIds?: string[]) {
    // B6.1a-3: shopIds limits a shop-scoped person to the shops they may act in.
    const journalShop = shopId ? { shopId } : shopIds ? { shopId: { in: shopIds } } : undefined;
    const lines = await this.prisma.openingBalanceLine.groupBy({
      by: ['accountType', 'accountName'],
      where: { companyId, ...(journalShop ? { journal: journalShop } : {}) },
      _sum: { debit: true, credit: true },
    });
    const accounts = lines
      .map((row) => {
        const debit = row._sum.debit ?? new Prisma.Decimal(0);
        const credit = row._sum.credit ?? new Prisma.Decimal(0);
        return { accountType: row.accountType, accountName: row.accountName, debit: debit.toFixed(2), credit: credit.toFixed(2), balance: debit.sub(credit).toFixed(2) };
      })
      .filter((row) => row.balance !== '0.00')
      .sort((a, b) => a.accountType.localeCompare(b.accountType) || a.accountName.localeCompare(b.accountName));
    const totals = await this.prisma.openingBalanceLine.aggregate({
      where: { companyId, ...(journalShop ? { journal: journalShop } : {}) },
      _sum: { debit: true, credit: true },
    });
    const totalDebit = totals._sum.debit ?? new Prisma.Decimal(0);
    const totalCredit = totals._sum.credit ?? new Prisma.Decimal(0);
    const journals = await this.prisma.openingBalanceJournal.count({ where: { companyId, ...(journalShop ?? {}) } });
    return { accounts, totals: { debit: totalDebit.toFixed(2), credit: totalCredit.toFixed(2) }, journals, reconciled: totalDebit.eq(totalCredit) };
  }

  /** Statement lines for one customer or supplier in one shop. */
  partyLines(where: { customerId?: string; supplierId?: string; shopId: string }) {
    return this.prisma.openingBalanceLine.findMany({
      where: { customerId: where.customerId, supplierId: where.supplierId, journal: { shopId: where.shopId } },
      select: { id: true, debit: true, credit: true, journal: { select: { id: true, journalNumber: true, entryDate: true, reversalOfId: true, memo: true } } },
    });
  }
}
