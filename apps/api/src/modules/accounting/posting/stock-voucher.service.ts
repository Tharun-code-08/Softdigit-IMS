import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { AccountingBooksStatus, GlVoucherType, Prisma } from '@prisma/client';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { roundMoney } from '../../../common/utils/money';
import { LedgerPostingService, toLedgerHttpError } from '../ledger/ledger-posting.service';

/** Template accounts stock vouchers post to; all are default accounts locked once the books are active. */
export type StockAccountKey = 'stock_in_hand' | 'stock_received_not_billed' | 'stock_adjustment' | 'stock_damage' | 'cost_of_goods_sold';

export type StockVoucherLine = {
  key: StockAccountKey;
  shopId: string;
  /** Debit positive, credit negative. */
  amount: Prisma.Decimal;
  remarks?: string;
};

export type StockVoucherInput = {
  /** Any shop of the company: it identifies whose books these are. */
  shopId: string;
  sourceType: string;
  /** The document (or, for movements with no document, the stock ledger row) the voucher belongs to. */
  sourceId: string;
  sourceEvent: string;
  /** The document's date; omitted, today in the company's time zone. */
  postingDate?: Date;
  reference?: string | null;
  description?: string;
  lines: StockVoucherLine[];
  createdById?: string | null;
};

const ZERO = new Prisma.Decimal(0);

/** Goods-issue type (free text from the issue form) → the account the issued stock is charged to. */
export function goodsIssueAccount(issueType: string | null | undefined): StockAccountKey {
  const type = (issueType ?? '').trim().toLowerCase();
  if (type === 'sales order') return 'cost_of_goods_sold';
  if (type === 'damage') return 'stock_damage';
  return 'stock_adjustment';
}

/** Lines with the same account and shop netted together; zero lines dropped. */
export function netLines(lines: StockVoucherLine[]): StockVoucherLine[] {
  const byKey = new Map<string, StockVoucherLine>();
  for (const line of lines) {
    const k = `${line.key}:${line.shopId}`;
    const cur = byKey.get(k);
    byKey.set(k, cur ? { ...cur, amount: cur.amount.add(line.amount) } : { ...line, amount: new Prisma.Decimal(line.amount) });
  }
  return [...byKey.values()].map((l) => ({ ...l, amount: roundMoney(l.amount) })).filter((l) => !l.amount.eq(0));
}

/**
 * Posts the ledger voucher for a stock document, inside the document's own
 * transaction (accounting roadmap Phase 2.1). Does nothing unless the
 * company's books are active, so every stock flow behaves exactly as before
 * for companies without accounting. Amounts are the stock ledger values the
 * document actually wrote, never recomputed.
 */
@Injectable()
export class StockVoucherService {
  constructor(private readonly ledger: LedgerPostingService) {}

  async post(tx: Prisma.TransactionClient, input: StockVoucherInput): Promise<{ voucherId: string; replayed: boolean } | null> {
    const shop = await tx.shop.findUnique({ where: { id: input.shopId }, select: { companyId: true } });
    if (!shop?.companyId) return null;
    const companyId = shop.companyId;
    const books = await tx.accountingSettings.findUnique({ where: { companyId }, select: { status: true } });
    if (books?.status !== AccountingBooksStatus.ACTIVE) return null;

    const lines = netLines(input.lines);
    if (!lines.length) return null;
    const total = lines.reduce((sum, l) => sum.add(l.amount), ZERO);
    if (!total.eq(0)) {
      throw new InternalServerErrorException(`Stock voucher for ${input.sourceType} ${input.reference ?? input.sourceId} does not balance (${total.toFixed(2)})`);
    }

    const keys = [...new Set(lines.map((l) => l.key))];
    const accounts = await tx.glAccount.findMany({ where: { companyId, templateKey: { in: keys } }, select: { id: true, templateKey: true } });
    const accountOf = new Map(accounts.map((a) => [a.templateKey!, a.id]));
    const missing = keys.filter((k) => !accountOf.has(k));
    if (missing.length) {
      // Activation checks these accounts and locks them afterwards, so this means the chart was changed outside the API.
      throw new InternalServerErrorException(`Default account missing from the chart: ${missing.join(', ')}`);
    }

    const postingDate = input.postingDate ?? (await this.today(tx, companyId));
    try {
      const result = await this.ledger.post(tx, {
        companyId,
        voucherType: GlVoucherType.SYSTEM,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        sourceEvent: input.sourceEvent,
        postingDate,
        reference: input.reference ?? null,
        description: input.description,
        createdById: input.createdById ?? null,
        lines: lines.map((l) => ({
          accountId: accountOf.get(l.key)!,
          shopId: l.shopId,
          remarks: l.remarks,
          ...(l.amount.gt(0) ? { debit: l.amount } : { credit: l.amount.neg() }),
        })),
      });
      return { voucherId: result.voucher.id, replayed: result.replayed };
    } catch (error) {
      // A locked period, a date before the books start or a frozen account: the document cannot be posted.
      throw toLedgerHttpError(error);
    }
  }

  private async today(tx: Prisma.TransactionClient, companyId: string): Promise<Date> {
    const regional = await tx.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
  }
}
