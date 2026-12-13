import { ConflictException, Injectable, InternalServerErrorException } from '@nestjs/common';
import { AccountingBooksStatus, GlAccountType, GlPartyType, GlRootType, GlVoucherType, Prisma } from '@prisma/client';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { roundMoney } from '../../../common/utils/money';
import { LedgerPostingService, toLedgerHttpError } from '../ledger/ledger-posting.service';

/** Template accounts documents post to by key; all are default accounts locked once the books are active. */
export type AccountKey =
  | 'stock_in_hand'
  | 'stock_received_not_billed'
  | 'stock_adjustment'
  | 'stock_damage'
  | 'temporary_opening'
  | 'cost_of_goods_sold'
  | 'creditors'
  | 'debtors'
  | 'cash'
  | 'cash_short_over'
  | 'purchase_variance'
  | 'sales'
  | 'sales_returns'
  | 'output_cgst'
  | 'output_sgst'
  | 'output_igst'
  | 'output_cess'
  | 'round_off'
  | 'input_cgst'
  | 'input_sgst'
  | 'input_igst'
  | 'input_cess'
  | 'output_cgst_rcm'
  | 'output_sgst_rcm'
  | 'output_igst_rcm'
  | 'input_cgst_rcm'
  | 'input_sgst_rcm'
  | 'input_igst_rcm'
  | 'tds_payable'
  | 'exchange_gain_loss'
  | 'unrealized_exchange_gain_loss'
  | 'deferred_revenue'
  | 'deferred_expense';

export type VoucherLine = {
  /** The account by template key… */
  key?: AccountKey;
  /** …or by id (e.g. the bank account a payment went through). */
  accountId?: string;
  shopId: string;
  /** Debit positive, credit negative. */
  amount: Prisma.Decimal;
  partyType?: GlPartyType;
  partyId?: string;
  remarks?: string;
  /** Accounting dimensions (slice 10.1b): { dimensionId: valueId } on income and expense lines. */
  dimensions?: Record<string, string>;
};

export type VoucherInput = {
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
  /** The lines, or a function that builds them (only called when the books are active, so lookups cost nothing otherwise). */
  lines: VoucherLine[] | (() => Promise<VoucherLine[]>);
  createdById?: string | null;
};

export type MirrorInput = Omit<VoucherInput, 'sourceEvent'> & {
  /** The event whose voucher is undone (e.g. POST). */
  originalEvent: string;
  /** The event the undoing is recorded as (e.g. VOID, REVERSE). */
  event: string;
};

const ZERO = new Prisma.Decimal(0);

/** Goods-issue type (free text from the issue form) → the account the issued stock is charged to. */
export function goodsIssueAccount(issueType: string | null | undefined): AccountKey {
  const type = (issueType ?? '').trim().toLowerCase();
  if (type === 'sales order') return 'cost_of_goods_sold';
  if (type === 'damage') return 'stock_damage';
  return 'stock_adjustment';
}

/** A voucher line with its account found: what posting writes and a repost's preview shows. */
export type ResolvedLine = {
  accountId: string;
  shopId: string;
  partyType: GlPartyType | null;
  partyId: string | null;
  remarks?: string;
  amount: Prisma.Decimal;
  dimensions?: Record<string, string>;
};

/** The source event of a voucher posted again by a repost (8.2b): REPOST:1, REPOST:2… */
export const REPOST_PREFIX = 'REPOST:';

const dimensionsKey = (d: Record<string, string> | undefined) =>
  Object.entries(d ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join(',');
const lineKey = (l: VoucherLine) => `${l.key ?? ''}:${l.accountId ?? ''}:${l.shopId}:${l.partyType ?? ''}:${l.partyId ?? ''}:${dimensionsKey(l.dimensions)}`;

/** Lines with the same account, shop, party and dimensions netted together; zero lines dropped. */
export function netLines(lines: VoucherLine[]): VoucherLine[] {
  const byKey = new Map<string, VoucherLine>();
  for (const line of lines) {
    const k = lineKey(line);
    const cur = byKey.get(k);
    byKey.set(k, cur ? { ...cur, amount: cur.amount.add(line.amount) } : { ...line, amount: new Prisma.Decimal(line.amount) });
  }
  return [...byKey.values()].map((l) => ({ ...l, amount: roundMoney(l.amount) })).filter((l) => !l.amount.eq(0));
}

/** "Cash" (any case) is paid from Cash; anything else (bank transfer, cheque, UPI, card) through a bank account. */
export function paidInCash(method: string | null | undefined): boolean {
  return (method ?? '').trim().toUpperCase() === 'CASH';
}

/**
 * Posts the ledger voucher for a business document, inside the document's own
 * transaction (accounting roadmap Phase 2). Does nothing unless the company's
 * books are active, so every flow behaves exactly as before for companies
 * without accounting. Amounts come from the document (stock at the stock
 * ledger value it wrote), never recomputed.
 */
@Injectable()
export class DocumentVoucherService {
  constructor(private readonly ledger: LedgerPostingService) {}

  async post(tx: Prisma.TransactionClient, input: VoucherInput): Promise<{ voucherId: string; replayed: boolean } | null> {
    const companyId = await this.activeCompany(tx, input.shopId);
    if (!companyId) return null;

    const resolved = await this.resolveLines(tx, companyId, typeof input.lines === 'function' ? await input.lines() : input.lines, `${input.sourceType} ${input.reference ?? input.sourceId}`);
    if (!resolved.length) return null;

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
        lines: resolved.map((l) => ({
          accountId: l.accountId,
          shopId: l.shopId,
          partyType: l.partyType,
          partyId: l.partyId,
          remarks: l.remarks,
          dimensions: l.dimensions ?? null,
          ...(l.amount.gt(0) ? { debit: l.amount } : { credit: l.amount.neg() }),
        })),
      });
      return { voucherId: result.voucher.id, replayed: result.replayed };
    } catch (error) {
      // A locked period, a date before the books start or a frozen account: the document cannot be posted.
      throw toLedgerHttpError(error);
    }
  }

  /**
   * A voucher's lines as they would post: netted by account, shop, party and dimensions, zero lines dropped, balanced, and each
   * template key turned into the company's account. Shared by posting and by a repost's preview (8.2b).
   */
  async resolveLines(tx: Prisma.TransactionClient, companyId: string, raw: VoucherLine[], what: string): Promise<ResolvedLine[]> {
    const lines = netLines(raw);
    if (!lines.length) return [];
    const total = lines.reduce((sum, l) => sum.add(l.amount), ZERO);
    if (!total.eq(0)) throw new InternalServerErrorException(`Voucher for ${what} does not balance (${total.toFixed(2)})`);
    const keys = [...new Set(lines.filter((l) => l.key).map((l) => l.key!))];
    const accounts = keys.length ? await tx.glAccount.findMany({ where: { companyId, templateKey: { in: keys } }, select: { id: true, templateKey: true } }) : [];
    const accountOf = new Map(accounts.map((a) => [a.templateKey!, a.id]));
    const missing = keys.filter((k) => !accountOf.has(k));
    if (missing.length) {
      // Activation checks these accounts and locks them afterwards, so this means the chart was changed outside the API.
      throw new InternalServerErrorException(`Default account missing from the chart: ${missing.join(', ')}`);
    }
    return lines.map((l) => ({
      accountId: l.accountId ?? accountOf.get(l.key!)!,
      shopId: l.shopId,
      partyType: l.partyType ?? null,
      partyId: l.partyId ?? null,
      remarks: l.remarks,
      amount: l.amount,
      ...(l.dimensions && Object.keys(l.dimensions).length ? { dimensions: l.dimensions } : {}),
    }));
  }

  /**
   * Undo a document's voucher (a void, a payment reversal), dated today. When the
   * original voucher exists it is reversed exactly. When it does not, the
   * document predates the books, so its effect sits in the opening balances, and
   * the mirror of `lines` (given as the original event would have posted them)
   * is posted instead.
   */
  async reverseOrMirror(tx: Prisma.TransactionClient, input: MirrorInput): Promise<{ voucherId: string; replayed: boolean } | null> {
    const companyId = await this.activeCompany(tx, input.shopId);
    if (!companyId) return null;
    const original = await tx.glVoucher.findUnique({
      where: { companyId_sourceType_sourceId_sourceEvent: { companyId, sourceType: input.sourceType, sourceId: input.sourceId, sourceEvent: input.originalEvent } },
      select: { id: true },
    });
    if (original) {
      // A repost (8.2b) reverses the original and posts it again under REPOST:<n>: undo whichever stands now.
      const reposted = await tx.glVoucher.findFirst({
        where: { companyId, sourceType: input.sourceType, sourceId: input.sourceId, sourceEvent: { startsWith: REPOST_PREFIX }, reversesVoucherId: null, reversal: { is: null } },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      try {
        const result = await this.ledger.reverse(tx, {
          companyId,
          voucherId: (reposted ?? original).id,
          postingDate: input.postingDate ?? (await this.today(tx, companyId)),
          description: input.description,
          createdById: input.createdById ?? null,
        });
        return { voucherId: result.voucher.id, replayed: result.replayed };
      } catch (error) {
        throw toLedgerHttpError(error);
      }
    }
    const lines = typeof input.lines === 'function' ? await input.lines() : input.lines;
    return this.post(tx, {
      ...input,
      sourceEvent: input.event,
      lines: lines.map((l) => ({ ...l, amount: l.amount.neg() })),
    });
  }

  /**
   * The account money moved through: the account of the company's mode of
   * payment with that name (e.g. UPI → its clearing bank account), else Cash
   * for cash, otherwise the company's first active bank account (by code).
   */
  async cashOrBankAccount(tx: Prisma.TransactionClient, shopId: string, method: string | null | undefined): Promise<Pick<VoucherLine, 'key' | 'accountId'> | null> {
    const companyId = await this.activeCompany(tx, shopId);
    if (!companyId) return null;
    const name = method?.trim();
    if (name) {
      const mode = await tx.modeOfPayment.findFirst({
        where: { companyId, isActive: true, name: { equals: name, mode: 'insensitive' }, account: { isActive: true, isFrozen: false, isGroup: false } },
        select: { accountId: true },
      });
      if (mode?.accountId) return { accountId: mode.accountId };
    }
    if (paidInCash(method)) return { key: 'cash' };
    const bank = await tx.glAccount.findFirst({
      where: { companyId, accountType: GlAccountType.BANK, rootType: GlRootType.ASSET, isGroup: false, isActive: true, isFrozen: false },
      orderBy: { code: 'asc' },
      select: { id: true },
    });
    if (!bank) throw new ConflictException('Add an active bank account to the chart of accounts before recording bank payments');
    return { accountId: bank.id };
  }

  /** The company whose books are active, or null (no company, or books not active). */
  async activeCompany(tx: Prisma.TransactionClient, shopId: string): Promise<string | null> {
    const shop = await tx.shop.findUnique({ where: { id: shopId }, select: { companyId: true } });
    if (!shop?.companyId) return null;
    const books = await tx.accountingSettings.findUnique({ where: { companyId: shop.companyId }, select: { status: true } });
    return books?.status === AccountingBooksStatus.ACTIVE ? shop.companyId : null;
  }

  private async today(tx: Prisma.TransactionClient, companyId: string): Promise<Date> {
    const regional = await tx.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
  }
}
