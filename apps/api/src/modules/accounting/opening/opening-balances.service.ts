import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AccountingBooksStatus, AuditAction, GlAccountType, GlPartyType, GlRootType, JournalEntryStatus, JournalEntryType, Prisma, TransactionType } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { AuditService } from '../../audit/audit.service';
import { StockValuationService } from '../../stock/stock-valuation.service';
import { assertBooksSetUp, lockBooksConfig } from '../core/books-guards';
import { JournalEntryService } from '../journals/journal-entry.service';
import { toLedgerHttpError } from '../ledger/ledger-posting.service';

export const OPENING_SECTIONS = ['STOCK', 'RECEIVABLES', 'PAYABLES', 'RECEIVED_NOT_BILLED'] as const;
export type OpeningSectionKey = (typeof OPENING_SECTIONS)[number];

/** Lines per generated entry, leaving room for the Temporary Opening line (journal entries take up to 500). */
export const LINES_PER_ENTRY = 400;

/** Return states in which the goods have left the shop (a submitted return posts when the supplier acknowledges it). */
const RETURN_LEFT = ['POSTED', 'ACKNOWLEDGED', 'DONE'];
/** Bill states that are a real liability (a draft is not yet). */
const BILL_LIVE = ['ISSUED', 'PARTIALLY_PAID', 'PAID'];

const ZERO = new Prisma.Decimal(0);
const D = (v: Prisma.Decimal | string | number | null | undefined) => new Prisma.Decimal(v ?? 0);
const money = (v: Prisma.Decimal) => v.toFixed(2);

type Db = Prisma.TransactionClient | PrismaService;

export type OpeningLine = {
  accountId: string;
  accountCode: string;
  accountName: string;
  shopId: string | null;
  shopName: string | null;
  partyType: GlPartyType | null;
  partyId: string | null;
  partyName: string | null;
  debit: string;
  credit: string;
  detail: string;
};

export type OpeningSection = {
  key: OpeningSectionKey;
  title: string;
  description: string;
  lines: OpeningLine[];
  total: { debit: string; credit: string };
  /** Entries this tool already made for the section (cancelled ones left out). */
  entries: { id: string; entryNumber: string; status: JournalEntryStatus; totalDebit: string }[];
  /** Posted or waiting for approval: regenerate only after cancelling those. */
  locked: boolean;
};

/** A balance the system knows about that the books do not hold. Cash and bank have no source figure. */
export type OpeningGap = { key: OpeningSectionKey | 'CASH_AND_BANK'; expected: string | null; inBooks: string | null };

export type OpeningProposal = {
  books: AccountingBooksStatus;
  asOf: string;
  sections: OpeningSection[];
  unvaluedStock: { shopId: string; shopName: string; productId: string; productCode: string; productName: string; quantity: string; stockValue: string; suggestedUnitCost: string }[];
  unattributedReturns: { returnId: string; returnNumber: string; shopName: string; supplierName: string; amount: string }[];
  /** Posted Temporary Opening balance, debit positive; zero once the openings agree. */
  temporaryOpening: { accountId: string | null; balance: string };
  /** Opening drafts or entries waiting for approval, which still change the Temporary Opening balance. */
  pendingOpenings: number;
};

type Draft = Omit<OpeningLine, 'debit' | 'credit'> & { amount: Prisma.Decimal };

const TITLES: Record<OpeningSectionKey, { title: string; description: string }> = {
  STOCK: { title: 'Stock on hand', description: 'The book value of stock in each shop (stock ledger value), debited to Stock In Hand.' },
  RECEIVABLES: {
    title: 'Customer balances',
    description: 'Open invoices less unapplied credit notes, per customer and shop, on Debtors. A customer in credit shows on the credit side.',
  },
  PAYABLES: {
    title: 'Supplier balances',
    description: 'Open supplier bills less returns not yet set against a bill, per supplier and shop, on Creditors.',
  },
  RECEIVED_NOT_BILLED: {
    title: 'Received, not yet billed',
    description:
      'Goods receipts with no live supplier bill (less goods returned from them with no supplier recorded), credited to Stock Received But Not Billed. Leave this out if supplier bills are not recorded in the system.',
  },
};

/**
 * The opening-balance tool (accounting roadmap slice 1.5b): proposes the
 * starting position from the documents already in the system, writes it as
 * OPENING journal drafts against Temporary Opening for review and submission,
 * balances what is left in Temporary Opening to an equity account, and lets
 * stock with no value be given its unit cost first.
 *
 * Everything here runs only while the books are being set up.
 */
@Injectable()
export class OpeningBalancesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly journals: JournalEntryService,
    private readonly valuation: StockValuationService,
  ) {}

  async proposal(companyId: string, now: Date = new Date()): Promise<OpeningProposal> {
    const settings = await assertBooksSetUp(this.prisma as unknown as Prisma.TransactionClient, companyId);
    return this.build(this.prisma, companyId, settings.status, now);
  }

  /**
   * Write the chosen sections as OPENING drafts (up to 400 lines each, every one
   * balanced against Temporary Opening). The tool's earlier drafts for a section
   * are replaced; a section with a posted or pending entry is left alone.
   */
  async generateDrafts(user: RequestUser, companyId: string, input: { sections?: OpeningSectionKey[]; postingDate?: string }, now: Date = new Date()) {
    const wanted = new Set(input.sections?.length ? input.sections : OPENING_SECTIONS);
    return this.run(async (tx) => {
      await lockBooksConfig(tx, companyId);
      const settings = await assertBooksSetUp(tx, companyId);
      if (settings.status !== AccountingBooksStatus.SETTING_UP) throw new ConflictException('The books are active; opening balances can only be drafted while they are being set up');
      const proposal = await this.build(tx, companyId, settings.status, now);
      const temporary = proposal.temporaryOpening.accountId;
      if (!temporary) throw new ConflictException('The Temporary Opening account is missing from the chart');

      const created: { section: OpeningSectionKey; id: string; entryNumber: string; totalDebit: string }[] = [];
      const skipped: { section: OpeningSectionKey; reason: string }[] = [];
      for (const section of proposal.sections) {
        if (!wanted.has(section.key)) continue;
        if (section.locked) {
          skipped.push({ section: section.key, reason: 'Already posted or waiting for approval; cancel or reject it to draft again' });
          continue;
        }
        const drafts = section.entries.filter((e) => e.status === JournalEntryStatus.DRAFT).map((e) => e.id);
        if (drafts.length) {
          await tx.journalEntry.deleteMany({ where: { id: { in: drafts }, companyId, status: JournalEntryStatus.DRAFT } });
          await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'JOURNAL_ENTRY', entityId: drafts[0], oldValues: { replacedOpeningDrafts: drafts.length, section: section.key } }, tx);
        }
        if (!section.lines.length) {
          skipped.push({ section: section.key, reason: 'Nothing to open' });
          continue;
        }
        const chunks = chunk(section.lines, LINES_PER_ENTRY);
        for (const [index, lines] of chunks.entries()) {
          const entry = await this.journals.createDraftInTx(
            tx,
            user,
            companyId,
            {
              entryType: JournalEntryType.OPENING,
              postingDate: input.postingDate,
              remarks: `Opening balances: ${section.title.toLowerCase()}${chunks.length > 1 ? ` (part ${index + 1} of ${chunks.length})` : ''}`,
              lines: withTemporaryLine(lines, temporary),
            },
            `OPENING:${section.key}:${index + 1}`,
          );
          created.push({ section: section.key, id: entry.id, entryNumber: entry.entryNumber, totalDebit: money(entry.totalDebit) });
        }
      }
      return { created, skipped };
    });
  }

  /** Draft the entry that moves what is left in Temporary Opening to an equity account (capital or retained earnings). */
  async closeTemporary(user: RequestUser, companyId: string, input: { equityAccountId: string; postingDate?: string }, now: Date = new Date()) {
    return this.run(async (tx) => {
      await lockBooksConfig(tx, companyId);
      const settings = await assertBooksSetUp(tx, companyId);
      if (settings.status !== AccountingBooksStatus.SETTING_UP) throw new ConflictException('The books are active; opening balances can only be drafted while they are being set up');
      const proposal = await this.build(tx, companyId, settings.status, now);
      if (proposal.pendingOpenings > 0) {
        throw new ConflictException('Submit (and get approved) or delete the opening drafts first; they still change what is left in Temporary Opening');
      }
      const balance = D(proposal.temporaryOpening.balance);
      if (balance.eq(0)) throw new ConflictException('Temporary Opening is already at zero');
      const equity = await tx.glAccount.findFirst({ where: { id: input.equityAccountId, companyId } });
      if (!equity) throw new NotFoundException('Account not found');
      if (equity.rootType !== GlRootType.EQUITY || equity.isGroup || !equity.isActive || equity.isFrozen) {
        throw new BadRequestException('Choose an active equity account (such as Owner’s Capital or Retained Earnings), not a group');
      }
      const amount = Number(balance.abs().toFixed(2));
      const temporaryLine = balance.gt(0) ? { credit: amount } : { debit: amount };
      const equityLine = balance.gt(0) ? { debit: amount } : { credit: amount };
      const previous = await tx.journalEntry.count({ where: { companyId, generatedBy: { startsWith: 'OPENING:EQUITY:' } } });
      const entry = await this.journals.createDraftInTx(
        tx,
        user,
        companyId,
        {
          entryType: JournalEntryType.OPENING,
          postingDate: input.postingDate,
          remarks: `Opening balances: difference to ${equity.name}`,
          lines: [
            { accountId: proposal.temporaryOpening.accountId!, ...temporaryLine },
            { accountId: equity.id, ...equityLine },
          ],
        },
        `OPENING:EQUITY:${previous + 1}`,
      );
      return { id: entry.id, entryNumber: entry.entryNumber, totalDebit: money(entry.totalDebit) };
    });
  }

  /**
   * Give stock that has quantity but no value its unit cost: a quantity-neutral
   * pair of stock movements (out at the book value it has, back in at the
   * confirmed cost), so the stock ledger, average cost and stock value agree.
   */
  async confirmUnitCost(user: RequestUser, companyId: string, input: { shopId: string; productId: string; unitCost: number }, now: Date = new Date()) {
    return this.prisma.$transaction(
      async (tx) => {
        await lockBooksConfig(tx, companyId);
        const settings = await assertBooksSetUp(tx, companyId);
        if (settings.status !== AccountingBooksStatus.SETTING_UP) throw new ConflictException('The books are active; stock can only be revalued this way while they are being set up');
        const shop = await tx.shop.findFirst({ where: { id: input.shopId, companyId }, select: { id: true } });
        if (!shop) throw new NotFoundException('Shop not found');
        const summary = await tx.stockSummary.findUnique({ where: { shopId_productId: { shopId: input.shopId, productId: input.productId } } });
        if (!summary || summary.currentStock.lte(0)) throw new NotFoundException('This product has no stock in this shop');
        if (summary.stockValue.gt(0)) throw new ConflictException('This stock already has a value');
        const unitCost = D(input.unitCost);
        const date = businessDate(now, await timeZoneOf(tx, companyId));
        const nonce = randomUUID();
        const base = { type: TransactionType.ADJUSTMENT, ref: 'OPENING-COST', date, shopId: input.shopId, productId: input.productId, userId: user.id };
        await this.valuation.postOutflow(tx, { ...base, qty: summary.currentStock, remarks: 'Opening cost confirmed: out at book value', idempotencyKey: `opening-cost:${nonce}:out` });
        const inflow = await this.valuation.postInflow(tx, {
          ...base,
          qty: summary.currentStock,
          unitCost,
          remarks: `Opening cost confirmed at ${unitCost.toFixed(2)}`,
          idempotencyKey: `opening-cost:${nonce}:in`,
        });
        await this.audit.logTenant(
          user,
          {
            action: AuditAction.UPDATE,
            entityType: 'STOCK_OPENING_COST',
            entityId: input.productId,
            oldValues: { shopId: input.shopId, stockValue: summary.stockValue.toString() },
            newValues: { shopId: input.shopId, quantity: summary.currentStock.toString(), unitCost: unitCost.toString(), stockValue: inflow.totalCost.toString() },
          },
          tx,
        );
        return { shopId: input.shopId, productId: input.productId, quantity: summary.currentStock.toString(), unitCost: unitCost.toFixed(2), stockValue: money(inflow.totalCost) };
      },
      { timeout: 20_000, maxWait: 10_000 },
    );
  }

  /**
   * Balances the rest of the system knows about that the books do not hold yet:
   * each opening section against its account's ledger balance, and whether any
   * cash or bank balance has been entered at all. Activation asks about these.
   */
  async openingGaps(db: Db, companyId: string, now: Date = new Date()): Promise<OpeningGap[]> {
    const proposal = await this.build(db, companyId, AccountingBooksStatus.SETTING_UP, now);
    const gaps: OpeningGap[] = [];
    const accountIds = [...new Set(proposal.sections.flatMap((section) => section.lines.slice(0, 1).map((line) => line.accountId)))];
    const sums = accountIds.length
      ? await db.glEntry.groupBy({ by: ['accountId'], where: { companyId, accountId: { in: accountIds } }, _sum: { debit: true, credit: true } })
      : [];
    const sumOf = new Map(sums.map((row) => [row.accountId, row._sum]));
    for (const section of proposal.sections) {
      if (!section.lines.length) continue;
      const expected = D(section.total.debit).sub(D(section.total.credit));
      const sum = sumOf.get(section.lines[0].accountId);
      const inBooks = D(sum?.debit).sub(D(sum?.credit));
      // Short on the side the section opens; more than expected is a balance entered by hand, which is fine.
      const short = expected.abs().sub(expected.isNegative() ? inBooks.neg() : inBooks);
      if (short.gt(0.005)) gaps.push({ key: section.key, expected: money(expected.abs()), inBooks: money(expected.isNegative() ? inBooks.neg() : inBooks) });
    }
    const cashOrBank = await db.glEntry.count({
      where: { companyId, account: { accountType: { in: [GlAccountType.BANK, GlAccountType.CASH] }, rootType: GlRootType.ASSET } },
    });
    if (!cashOrBank) gaps.push({ key: 'CASH_AND_BANK', expected: null, inBooks: null });
    return gaps;
  }

  // ---------------------------------------------------------------------------

  private async build(db: Db, companyId: string, books: AccountingBooksStatus, now: Date): Promise<OpeningProposal> {
    const asOf = businessDate(now, await timeZoneOf(db, companyId));
    const accounts = await db.glAccount.findMany({
      where: { companyId, templateKey: { in: ['stock_in_hand', 'debtors', 'creditors', 'stock_received_not_billed', 'temporary_opening'] } },
      select: { id: true, code: true, name: true, templateKey: true },
    });
    const acc = new Map(accounts.map((a) => [a.templateKey!, a]));
    const shops = await db.shop.findMany({ where: { companyId }, select: { id: true, shopName: true } });
    const shopName = new Map(shops.map((s) => [s.id, s.shopName]));

    const [stock, unvalued, invoices, credits, bills, unbilledReceipts, returns, generated] = await Promise.all([
      db.$queryRaw<{ shop_id: string; value: Prisma.Decimal; products: bigint }[]>(Prisma.sql`
        SELECT ss.shop_id, sum(ss.stock_value) AS value, count(*)::bigint AS products
        FROM stock_summary ss JOIN shops s ON s.id = ss.shop_id
        WHERE s.company_id = ${companyId}::uuid AND ss.stock_value <> 0
        GROUP BY ss.shop_id`),
      db.$queryRaw<{ shop_id: string; product_id: string; product_code: string; description: string; current_stock: Prisma.Decimal; stock_value: Prisma.Decimal; avg_cost: Prisma.Decimal; purchase_price: Prisma.Decimal }[]>(Prisma.sql`
        SELECT ss.shop_id, ss.product_id, p.product_code, p.description, ss.current_stock, ss.stock_value, ss.avg_cost, p.purchase_price
        FROM stock_summary ss JOIN shops s ON s.id = ss.shop_id JOIN products p ON p.id = ss.product_id
        WHERE s.company_id = ${companyId}::uuid AND ss.current_stock > 0 AND ss.stock_value <= 0
        ORDER BY s.shop_name, p.product_code
        LIMIT 500`),
      db.$queryRaw<{ shop_id: string; customer_id: string; name: string; open: Prisma.Decimal; n: bigint }[]>(Prisma.sql`
        SELECT i.shop_id, i.customer_id, c.customer_name AS name, sum(round(i.total_value * coalesce(i.fx_rate_used, 1), 2) - round((i.paid_value + i.credited_value) * coalesce(i.fx_rate_used, 1), 2)) AS open, count(*)::bigint AS n
        FROM invoice_header i JOIN shops s ON s.id = i.shop_id JOIN customers c ON c.id = i.customer_id
        WHERE s.company_id = ${companyId}::uuid AND i.status IN ('ISSUED', 'PARTIALLY_PAID') AND NOT i.is_opening
          AND i.total_value - i.paid_value - i.credited_value <> 0
        GROUP BY i.shop_id, i.customer_id, c.customer_name`),
      db.$queryRaw<{ shop_id: string; customer_id: string; name: string; unapplied: Prisma.Decimal; n: bigint }[]>(Prisma.sql`
        SELECT cn.shop_id, cn.customer_id, c.customer_name AS name, sum(cn.amount - cn.applied_amount) AS unapplied, count(*)::bigint AS n
        FROM credit_notes cn JOIN shops s ON s.id = cn.shop_id JOIN customers c ON c.id = cn.customer_id
        WHERE s.company_id = ${companyId}::uuid AND cn.status IN ('ISSUED', 'APPLIED') AND cn.amount - cn.applied_amount > 0
        GROUP BY cn.shop_id, cn.customer_id, c.customer_name`),
      db.$queryRaw<{ shop_id: string; supplier_id: string; name: string; open: Prisma.Decimal; n: bigint }[]>(Prisma.sql`
        SELECT b.shop_id, b.supplier_id, sp.supplier_name AS name,
               sum(round(b.total_value * coalesce(b.fx_rate_used, 1), 2) - round((b.paid_value + b.debited_value + b.tds_amount) * coalesce(b.fx_rate_used, 1), 2)) AS open, count(*)::bigint AS n
        FROM supplier_bill_header b JOIN shops s ON s.id = b.shop_id JOIN suppliers sp ON sp.id = b.supplier_id
        WHERE s.company_id = ${companyId}::uuid AND b.status IN ('ISSUED', 'PARTIALLY_PAID') AND NOT b.is_opening
          AND b.total_value - b.paid_value - b.debited_value - b.tds_amount <> 0
        GROUP BY b.shop_id, b.supplier_id, sp.supplier_name`),
      db.$queryRaw<{ id: string; shop_id: string; value: Prisma.Decimal }[]>(Prisma.sql`
        SELECT g.id, g.shop_id, coalesce(g.total_value, (SELECT sum(gi.line_value) FROM goods_receipt_items gi WHERE gi.gr_header_id = g.id), 0) AS value
        FROM goods_receipt_header g JOIN shops s ON s.id = g.shop_id
        WHERE s.company_id = ${companyId}::uuid AND g.status <> 'DRAFT'
          AND NOT EXISTS (SELECT 1 FROM supplier_bill_header b WHERE b.goods_receipt_id = g.id AND b.status::text = ANY(${BILL_LIVE}))`),
      db.$queryRaw<{ id: string; return_number: string; shop_id: string; supplier_id: string | null; supplier_name: string; name: string | null; goods_receipt_id: string | null; undebited: Prisma.Decimal }[]>(Prisma.sql`
        SELECT r.id, r.return_number, r.shop_id, r.supplier_id, r.supplier_name, sp.supplier_name AS name, r.goods_receipt_id, r.total_value - r.debited_amount AS undebited
        FROM supplier_returns r JOIN shops s ON s.id = r.shop_id LEFT JOIN suppliers sp ON sp.id = r.supplier_id
        WHERE s.company_id = ${companyId}::uuid AND r.status::text = ANY(${RETURN_LEFT}) AND r.total_value - r.debited_amount > 0`),
      db.journalEntry.findMany({
        where: { companyId, generatedBy: { startsWith: 'OPENING:' }, status: { not: JournalEntryStatus.CANCELLED } },
        select: { id: true, entryNumber: true, status: true, totalDebit: true, generatedBy: true },
        orderBy: { entryNumber: 'asc' },
      }),
    ]);

    // Stock.
    const stockDrafts: Draft[] = [];
    const stockAccount = acc.get('stock_in_hand');
    if (stockAccount) {
      for (const row of stock) {
        stockDrafts.push({
          ...line(stockAccount, row.shop_id, shopName.get(row.shop_id) ?? null),
          amount: D(row.value),
          detail: `${row.products} product${Number(row.products) === 1 ? '' : 's'} in stock`,
        });
      }
    }

    // Customers: open invoices less unapplied credit.
    const receivableDrafts: Draft[] = [];
    const debtors = acc.get('debtors');
    if (debtors) {
      const byParty = new Map<string, { shopId: string; partyId: string; name: string; invoices: Prisma.Decimal; n: number; credit: Prisma.Decimal; c: number }>();
      const get = (shopId: string, partyId: string, name: string) => {
        const key = `${shopId}:${partyId}`;
        if (!byParty.has(key)) byParty.set(key, { shopId, partyId, name, invoices: ZERO, n: 0, credit: ZERO, c: 0 });
        return byParty.get(key)!;
      };
      for (const row of invoices) Object.assign(get(row.shop_id, row.customer_id, row.name), { invoices: D(row.open), n: Number(row.n) });
      for (const row of credits) Object.assign(get(row.shop_id, row.customer_id, row.name), { credit: D(row.unapplied), c: Number(row.n) });
      for (const p of byParty.values()) {
        const parts = [p.n ? `${p.n} open invoice${p.n === 1 ? '' : 's'} ${money(p.invoices)}` : '', p.c ? `unapplied credit ${money(p.credit)}` : ''].filter(Boolean);
        receivableDrafts.push({
          ...line(debtors, p.shopId, shopName.get(p.shopId) ?? null, GlPartyType.CUSTOMER, p.partyId, p.name),
          amount: p.invoices.sub(p.credit),
          detail: parts.join('; '),
        });
      }
    }

    // Goods received but not billed (net of returns from those receipts), and returns that reduce what suppliers are owed.
    const unbilled = new Map(unbilledReceipts.map((g) => [g.id, g]));
    const receivedByShop = new Map<string, { value: Prisma.Decimal; receipts: number }>();
    for (const g of unbilledReceipts) {
      const cur = receivedByShop.get(g.shop_id) ?? { value: ZERO, receipts: 0 };
      receivedByShop.set(g.shop_id, { value: cur.value.add(D(g.value)), receipts: cur.receipts + 1 });
    }
    const supplierReturns = new Map<string, { shopId: string; partyId: string; name: string; amount: Prisma.Decimal; n: number }>();
    const unattributedReturns: OpeningProposal['unattributedReturns'] = [];
    for (const r of returns) {
      const amount = D(r.undebited);
      // A return naming its supplier is owed back by that supplier, even before the goods were billed: the bill,
      // when it comes, credits the supplier in full (the same rule the supplier return voucher follows). Only a
      // return with no supplier recorded reduces received-not-billed instead.
      if (!r.supplier_id) {
        if (r.goods_receipt_id && unbilled.has(r.goods_receipt_id)) {
          const cur = receivedByShop.get(r.shop_id)!;
          cur.value = cur.value.sub(amount);
        } else {
          unattributedReturns.push({ returnId: r.id, returnNumber: r.return_number, shopName: shopName.get(r.shop_id) ?? '', supplierName: r.supplier_name, amount: money(amount) });
        }
        continue;
      }
      const key = `${r.shop_id}:${r.supplier_id}`;
      const cur = supplierReturns.get(key) ?? { shopId: r.shop_id, partyId: r.supplier_id, name: r.name ?? r.supplier_name, amount: ZERO, n: 0 };
      supplierReturns.set(key, { ...cur, amount: cur.amount.add(amount), n: cur.n + 1 });
    }

    const receivedDrafts: Draft[] = [];
    const clearing = acc.get('stock_received_not_billed');
    if (clearing) {
      for (const [shopId, v] of receivedByShop) {
        if (v.value.lte(0)) continue;
        receivedDrafts.push({
          ...line(clearing, shopId, shopName.get(shopId) ?? null),
          // A credit balance: shown as a negative amount (credit side).
          amount: v.value.neg(),
          detail: `${v.receipts} goods receipt${v.receipts === 1 ? '' : 's'} without a supplier bill`,
        });
      }
    }

    // Suppliers: open bills (credit) less returns not set against a bill (debit).
    const payableDrafts: Draft[] = [];
    const creditors = acc.get('creditors');
    if (creditors) {
      const byParty = new Map<string, { shopId: string; partyId: string; name: string; bills: Prisma.Decimal; n: number; returns: Prisma.Decimal; r: number }>();
      for (const row of bills) byParty.set(`${row.shop_id}:${row.supplier_id}`, { shopId: row.shop_id, partyId: row.supplier_id, name: row.name, bills: D(row.open), n: Number(row.n), returns: ZERO, r: 0 });
      for (const [key, ret] of supplierReturns) {
        const cur = byParty.get(key) ?? { shopId: ret.shopId, partyId: ret.partyId, name: ret.name, bills: ZERO, n: 0, returns: ZERO, r: 0 };
        byParty.set(key, { ...cur, returns: ret.amount, r: ret.n });
      }
      for (const p of byParty.values()) {
        const parts = [p.n ? `${p.n} open bill${p.n === 1 ? '' : 's'} ${money(p.bills)}` : '', p.r ? `${p.r} return${p.r === 1 ? '' : 's'} not set against a bill ${money(p.returns)}` : ''].filter(Boolean);
        payableDrafts.push({
          ...line(creditors, p.shopId, shopName.get(p.shopId) ?? null, GlPartyType.SUPPLIER, p.partyId, p.name),
          amount: p.returns.sub(p.bills),
          detail: parts.join('; '),
        });
      }
    }

    const draftsBySection: Record<OpeningSectionKey, Draft[]> = {
      STOCK: stockDrafts,
      RECEIVABLES: receivableDrafts,
      PAYABLES: payableDrafts,
      RECEIVED_NOT_BILLED: receivedDrafts,
    };

    const sections: OpeningSection[] = OPENING_SECTIONS.map((key) => {
      const lines = draftsBySection[key]
        .filter((d) => !d.amount.eq(0))
        .sort((a, b) => (a.shopName ?? '').localeCompare(b.shopName ?? '') || (a.partyName ?? '').localeCompare(b.partyName ?? ''))
        .map(toLine);
      const entries = generated
        .filter((e) => e.generatedBy?.startsWith(`OPENING:${key}:`))
        .map((e) => ({ id: e.id, entryNumber: e.entryNumber, status: e.status, totalDebit: money(e.totalDebit) }));
      return {
        key,
        ...TITLES[key],
        lines,
        total: {
          debit: money(lines.reduce((sum, l) => sum.add(l.debit), ZERO)),
          credit: money(lines.reduce((sum, l) => sum.add(l.credit), ZERO)),
        },
        entries,
        locked: entries.some((e) => e.status === JournalEntryStatus.POSTED || e.status === JournalEntryStatus.PENDING_APPROVAL),
      };
    });

    const temporary = acc.get('temporary_opening') ?? null;
    const temp = temporary ? await db.glEntry.aggregate({ where: { companyId, accountId: temporary.id }, _sum: { debit: true, credit: true } }) : null;
    const pendingOpenings = await db.journalEntry.count({
      where: { companyId, entryType: JournalEntryType.OPENING, status: { in: [JournalEntryStatus.DRAFT, JournalEntryStatus.PENDING_APPROVAL] } },
    });

    return {
      books,
      asOf: asOf.toISOString().slice(0, 10),
      sections,
      unvaluedStock: unvalued.map((u) => ({
        shopId: u.shop_id,
        shopName: shopName.get(u.shop_id) ?? '',
        productId: u.product_id,
        productCode: u.product_code,
        productName: u.description,
        quantity: D(u.current_stock).toString(),
        stockValue: money(D(u.stock_value)),
        suggestedUnitCost: money(D(u.avg_cost).gt(0) ? D(u.avg_cost) : D(u.purchase_price)),
      })),
      unattributedReturns,
      temporaryOpening: { accountId: temporary?.id ?? null, balance: money(D(temp?._sum.debit).sub(D(temp?._sum.credit))) },
      pendingOpenings,
    };
  }

  /** Run in a transaction (long enough for a few thousand lines), with ledger errors as HTTP errors. */
  private async run<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(work, { timeout: 60_000, maxWait: 10_000 });
    } catch (error) {
      throw toLedgerHttpError(error);
    }
  }
}

function line(
  account: { id: string; code: string; name: string },
  shopId: string | null,
  shopName: string | null,
  partyType: GlPartyType | null = null,
  partyId: string | null = null,
  partyName: string | null = null,
): Omit<Draft, 'amount' | 'detail'> {
  return { accountId: account.id, accountCode: account.code, accountName: account.name, shopId, shopName, partyType, partyId, partyName };
}

/** A signed amount (debit positive) as a debit or credit line. */
function toLine(draft: Draft): OpeningLine {
  const { amount, ...rest } = draft;
  return { ...rest, debit: money(amount.gt(0) ? amount : ZERO), credit: money(amount.lt(0) ? amount.neg() : ZERO) };
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Journal lines for a chunk, plus the Temporary Opening line that balances it. */
export function withTemporaryLine(lines: OpeningLine[], temporaryAccountId: string) {
  const out: { accountId: string; debit?: number; credit?: number; shopId?: string; partyType?: GlPartyType; partyId?: string; remarks?: string }[] = lines.map((l) => ({
    accountId: l.accountId,
    ...(Number(l.debit) > 0 ? { debit: Number(l.debit) } : { credit: Number(l.credit) }),
    ...(l.shopId ? { shopId: l.shopId } : {}),
    ...(l.partyType && l.partyId ? { partyType: l.partyType, partyId: l.partyId } : {}),
    remarks: l.detail.slice(0, 300) || undefined,
  }));
  const net = lines.reduce((sum, l) => sum.add(l.debit).sub(l.credit), ZERO);
  if (!net.eq(0)) out.push({ accountId: temporaryAccountId, ...(net.gt(0) ? { credit: Number(net.toFixed(2)) } : { debit: Number(net.neg().toFixed(2)) }), remarks: 'Balancing entry' });
  return out;
}

async function timeZoneOf(db: Db, companyId: string): Promise<string> {
  const regional = await db.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
  return isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE;
}
