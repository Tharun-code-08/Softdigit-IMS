import { InvoiceStatus, Prisma } from '@prisma/client';
import { aKind } from '@/common/integrations/connection-kinds';
import {
  a1Sheet,
  clearValues,
  columnLetters,
  findOrAddTab,
  GoogleSheetsError,
  growTab,
  MAX_SHEET_ROWS,
  readValues,
  writeValues,
  type GoogleSheetsAccess,
  type GoogleSheetsCall,
  type SheetCell,
} from '@/common/integrations/google-sheets/google-sheets-api';
import {
  SHEETS_INVOICES_ACTION,
  SHEETS_SETTLE_MS,
  SHEETS_STOCK_ACTION,
  SheetsBusy,
  sheetDate,
  sheetNumber,
  sheetsSync,
  sheetTime,
  withSheetsLease,
  type SheetsSync,
} from '@/common/integrations/google-sheets/google-sheets-syncs';
import { EgressBlockedError, egressPolicyFromEnv } from '@/common/net/safe-egress';
import { invoiceOpenBalance } from '@/common/utils/invoice-balance';
import type { Contract } from '../plugins/contract';
import type { ActionContext, ActionResult, WorkflowAction } from '../plugins/action-registry';
import type { ShopifyActionDeps } from './shopify-actions';

/** What a Google Sheets action needs: the same as a Shopify one (the database, the connections, the HTTP client). */
export type SheetsActionDeps = ShopifyActionDeps;

/** A failure that needs a person: recorded as FAILED, not retried. */
export const sheetsFinal = (detail: string): ActionResult => ({ performed: false, detail: `google sheets: ${detail}`, retryable: false });

/** A failure as the runner records it: Google's own errors as classified, a blocked call as BLOCKED, a busy sync and anything else retried. */
export function sheetsFailure(err: unknown): ActionResult {
  if (err instanceof EgressBlockedError) return { performed: false, detail: `google sheets: blocked: ${err.message}`, retryable: false };
  if (err instanceof GoogleSheetsError) return { performed: false, detail: `google sheets: ${err.message}`, retryable: err.retryable };
  if (err instanceof SheetsBusy) return { performed: false, detail: `google sheets: ${err.message}`, retryable: true };
  // The database, most likely: worth another attempt.
  return { performed: false, detail: `google sheets: ${(err as Error).message}`, retryable: true };
}

/** The Google Sheets connection a sync's params name, in the run's company, or why there is none. */
export async function sheetsAccount(
  connections: SheetsActionDeps['connections'],
  name: unknown,
): Promise<{ readonly id: string; readonly access: GoogleSheetsAccess } | { failed: ActionResult }> {
  if (typeof name !== 'string') return { failed: sheetsFinal('no connection named') };
  const connection = await connections(name);
  if (!connection) return { failed: sheetsFinal(`no connection named ${name}`) };
  if (connection.kind !== 'GOOGLE_SHEETS' || !connection.googleSheets) return { failed: sheetsFinal(`${name} is ${aKind(connection.kind)} connection, not a Google Sheets one`) };
  return { id: connection.id, access: connection.googleSheets };
}

/** The API call settings for a Google Sheets action's run: the egress policy, the HTTP client, the key's purpose. */
export function sheetsCall(deps: Pick<SheetsActionDeps, 'policy' | 'http'>, type: string, ctx: ActionContext): GoogleSheetsCall {
  return {
    policy: (deps.policy ?? (() => egressPolicyFromEnv()))(),
    deps: deps.http?.() ?? {},
    purpose: `${type} (sync ${ctx.nodeKey ?? '?'} v${ctx.workflowVersion ?? '?'}, correlation ${ctx.correlationId ?? '-'})`,
  };
}

const CONNECTION_PARAM: Contract['params'] = { connection: { type: 'string', description: 'Name of a Google Sheets connection', required: true } };

/**
 * The first cell of a tab a sync keeps: its header's first column. A tab whose first cell is
 * something else holds someone else's data, and is never written over.
 */
function checkHeader(column: readonly (readonly SheetCell[])[], first: string, sheet: string): void {
  const cell = column[0]?.[0];
  if (cell === undefined || cell === null || cell === '') return;
  if (String(cell).trim() !== first) {
    throw new GoogleSheetsError(`the tab "${sheet}" holds other data (its first cell is not "${first}"): give the sync an empty tab, or the name of a new one`, false);
  }
}

/** The columns of an invoice row, in order. Invoice ID finds the row again; nothing else is read back. */
export const INVOICE_COLUMNS = [
  'Invoice ID',
  'Invoice number',
  'Kind',
  'Status',
  'Invoice date',
  'Due date',
  'Customer',
  'Customer GSTIN',
  'Place of supply',
  'Currency',
  'Taxable value',
  'CGST',
  'SGST',
  'IGST',
  'Cess',
  'Total',
  'Paid',
  'Credited',
  'Balance due',
  'Updated',
] as const;
/** Invoices one run reads; a fuller backlog is read on by the next run at once. */
export const INVOICES_PER_RUN = 200;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Invoices to a Google Sheets tab (#195): one row per issued invoice, added when the invoice is first
 * written and updated in place when it changes (a payment, a credit note, voiding).
 *
 * - Each run reads the invoices changed since the sync's cursor (once their transaction has surely
 *   committed), writes them in one call, and moves the cursor. Drafts are not written.
 * - A row is found again by its invoice's id in column A, so sorting, filtering or adding columns
 *   after the last one does not lose it; a row deleted by hand is added again at the next change.
 * - Exactly once: the sync's lease keeps two of its jobs from writing at once, so a row is added once.
 * - Values are written as they are (RAW): text is never run as a formula.
 */
export class SheetsInvoicesSyncAction implements WorkflowAction {
  readonly type = SHEETS_INVOICES_ACTION;
  readonly executable = true;
  readonly contract: Contract = {
    version: 1,
    strict: true,
    description: "Write the company's changed invoices to a Google Sheets tab, a row per invoice (an invoice sync, #195).",
    params: CONNECTION_PARAM,
  };

  constructor(
    private readonly deps: SheetsActionDeps,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult> {
    const account = await sheetsAccount(this.deps.connections, params?.connection);
    if ('failed' in account) return account.failed;
    const sync = await sheetsSync(this.deps.prisma, ctx.companyId, ctx.syncId);
    if (!sync) return sheetsFinal('no Google Sheets sync to run');
    const now = this.now();
    const settled = new Date(now.getTime() - SHEETS_SETTLE_MS);
    const after = sync.cursorAt
      ? { OR: [{ updatedAt: { gt: sync.cursorAt } }, ...(sync.cursorId ? [{ updatedAt: sync.cursorAt, id: { gt: sync.cursorId } }] : [])] }
      : {};
    try {
      const invoices = await this.deps.prisma.invoiceHeader.findMany({
        where: { shop: { companyId: ctx.companyId }, ...after, updatedAt: { lte: settled } },
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
        take: INVOICES_PER_RUN,
        select: {
          id: true,
          invoiceNumber: true,
          kind: true,
          status: true,
          invoiceDate: true,
          dueDate: true,
          placeOfSupply: true,
          currency: true,
          totalValue: true,
          paidValue: true,
          creditedValue: true,
          totalCgst: true,
          totalSgst: true,
          totalIgst: true,
          totalCess: true,
          updatedAt: true,
          customer: { select: { customerName: true, taxId: true } },
          items: { select: { taxableValue: true } },
        },
      });
      if (!invoices.length) return { performed: true, detail: 'google sheets: no changed invoices' };
      const issued = invoices.filter((i) => i.status !== InvoiceStatus.DRAFT);
      const written = issued.length
        ? await withSheetsLease(this.deps.prisma, ctx.companyId, sync, () => this.write(account.access, sync, issued.map(invoiceRow), sheetsCall(this.deps, this.type, ctx)), this.now)
        : { added: 0, updated: 0 };
      const last = invoices[invoices.length - 1];
      await this.deps.prisma.integrationSync.update({
        where: { id: sync.id },
        // A full batch: more may be waiting, so the next tick runs the sync again.
        data: { cursorAt: last.updatedAt, cursorId: last.id, ...(invoices.length === INVOICES_PER_RUN ? { nextRunAt: now } : {}) },
      });
      return { performed: true, detail: `google sheets: "${sync.sheet}": added ${written.added} and updated ${written.updated} invoice row(s)` };
    } catch (err) {
      return sheetsFailure(err);
    }
  }

  /** Adds or updates each invoice's row, in one write. */
  private async write(access: GoogleSheetsAccess, sync: SheetsSync, rows: SheetCell[][], call: GoogleSheetsCall): Promise<{ added: number; updated: number }> {
    const tab = await findOrAddTab(access, sync.spreadsheetId, sync.sheet, call);
    const column = await readValues(access, sync.spreadsheetId, `${a1Sheet(sync.sheet)}!A:A`, call);
    checkHeader(column, INVOICE_COLUMNS[0], sync.sheet);
    const at = new Map<string, number>();
    column.forEach((cells, index) => {
      const id = cells[0];
      if (index > 0 && typeof id === 'string' && UUID.test(id.trim())) at.set(id.trim().toLowerCase(), index + 1);
    });
    const last = INVOICE_COLUMNS.length;
    const range = (row: number) => `${a1Sheet(sync.sheet)}!A${row}:${columnLetters(last)}${row}`;
    const data: { range: string; values: SheetCell[][] }[] = [];
    // The header goes in once, on an empty tab; a header changed by hand is left as it is.
    if (!column.length || column[0]?.[0] === undefined || column[0]?.[0] === null || column[0]?.[0] === '') data.push({ range: range(1), values: [[...INVOICE_COLUMNS]] });
    let next = Math.max(column.length, 1) + 1;
    let added = 0;
    for (const row of rows) {
      const found = at.get(String(row[0]).toLowerCase());
      if (!found) added += 1;
      data.push({ range: range(found ?? next++), values: [row] });
    }
    if (next - 1 > MAX_SHEET_ROWS) throw new GoogleSheetsError(`the tab "${sync.sheet}" would hold more than ${MAX_SHEET_ROWS} rows: give the sync a new tab`, false);
    await growTab(access, sync.spreadsheetId, tab, { rows: next - 1, columns: last }, call);
    await writeValues(access, sync.spreadsheetId, data, call);
    return { added, updated: rows.length - added };
  }
}

type InvoiceForRow = {
  id: string;
  invoiceNumber: string;
  kind: string;
  status: string;
  invoiceDate: Date;
  dueDate: Date | null;
  placeOfSupply: string | null;
  currency: string;
  totalValue: Prisma.Decimal;
  paidValue: Prisma.Decimal;
  creditedValue: Prisma.Decimal;
  totalCgst: Prisma.Decimal;
  totalSgst: Prisma.Decimal;
  totalIgst: Prisma.Decimal;
  totalCess: Prisma.Decimal;
  updatedAt: Date;
  customer: { customerName: string; taxId: string | null } | null;
  items: { taxableValue: Prisma.Decimal }[];
};

/** An invoice's row: amounts as numbers, dates as YYYY-MM-DD. A voided invoice owes nothing. */
export function invoiceRow(invoice: InvoiceForRow): SheetCell[] {
  const tax = new Prisma.Decimal(invoice.totalCgst).add(invoice.totalSgst).add(invoice.totalIgst).add(invoice.totalCess);
  // From its lines; an invoice taken on with no lines (an opening balance) is its total less its tax.
  const taxable = invoice.items.length ? invoice.items.reduce((sum, i) => sum.add(i.taxableValue), new Prisma.Decimal(0)) : new Prisma.Decimal(invoice.totalValue).sub(tax);
  const due = invoice.status === InvoiceStatus.VOID ? new Prisma.Decimal(0) : invoiceOpenBalance(invoice);
  return [
    invoice.id,
    invoice.invoiceNumber,
    invoice.kind,
    invoice.status,
    sheetDate(invoice.invoiceDate),
    sheetDate(invoice.dueDate),
    invoice.customer?.customerName ?? '',
    invoice.customer?.taxId ?? '',
    invoice.placeOfSupply ?? '',
    invoice.currency,
    sheetNumber(taxable),
    sheetNumber(invoice.totalCgst),
    sheetNumber(invoice.totalSgst),
    sheetNumber(invoice.totalIgst),
    sheetNumber(invoice.totalCess),
    sheetNumber(invoice.totalValue),
    sheetNumber(invoice.paidValue),
    sheetNumber(invoice.creditedValue),
    sheetNumber(due),
    sheetTime(invoice.updatedAt),
  ];
}

/** The columns of the stock tab, in order. */
export const STOCK_COLUMNS = ['SKU', 'Product', 'Category', 'UOM', 'HSN', 'On hand', 'Average cost', 'Stock value', 'Last movement'] as const;

/**
 * One shop's stock to a Google Sheets tab (#195): the tab is rewritten whole, a row per product the
 * shop stocks (and any other it holds stock of), by SKU, whenever the shop's stock, its products or
 * their assignment to it changed since the last run.
 *
 * - The rows are written over the old ones and any left below are cleared after, so the tab is
 *   never empty in between.
 * - The sync's lease keeps two of its jobs from rewriting the tab at once.
 */
export class SheetsStockSyncAction implements WorkflowAction {
  readonly type = SHEETS_STOCK_ACTION;
  readonly executable = true;
  readonly contract: Contract = {
    version: 1,
    strict: true,
    description: "Rewrite a Google Sheets tab with one shop's stock, a row per product (a stock sync, #195).",
    params: CONNECTION_PARAM,
  };

  constructor(
    private readonly deps: SheetsActionDeps,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult> {
    const account = await sheetsAccount(this.deps.connections, params?.connection);
    if ('failed' in account) return account.failed;
    const sync = await sheetsSync(this.deps.prisma, ctx.companyId, ctx.syncId);
    if (!sync?.shopId) return sheetsFinal('no Google Sheets stock sync to run');
    const shop = await this.deps.prisma.shop.findFirst({ where: { id: sync.shopId, companyId: ctx.companyId }, select: { id: true, shopNumber: true } });
    if (!shop) return sheetsFinal(`shop ${sync.shopId} is not one of this company's`);
    const now = this.now();
    const settled = new Date(now.getTime() - SHEETS_SETTLE_MS);
    try {
      if (sync.cursorAt && !(await this.changedSince(shop.id, sync.cursorAt))) return { performed: true, detail: `google sheets: no stock changes in shop ${shop.shopNumber}` };
      const rows = await this.rows(shop.id);
      if (rows.length + 1 > MAX_SHEET_ROWS) return sheetsFinal(`shop ${shop.shopNumber} stocks more than ${MAX_SHEET_ROWS - 1} products, more than one tab holds`);
      await withSheetsLease(this.deps.prisma, ctx.companyId, sync, () => this.write(account.access, sync, rows, sheetsCall(this.deps, this.type, ctx)), this.now);
      // From a minute ago: a change committed late, with an earlier time, is still seen by the next run.
      await this.deps.prisma.integrationSync.update({ where: { id: sync.id }, data: { cursorAt: settled, cursorId: null } });
      return { performed: true, detail: `google sheets: "${sync.sheet}": wrote ${rows.length} product(s) of shop ${shop.shopNumber}` };
    } catch (err) {
      return sheetsFailure(err);
    }
  }

  /** Whether the shop's stock, its products or their assignment to it changed after the cursor. */
  private async changedSince(shopId: string, since: Date): Promise<boolean> {
    const after = { updatedAt: { gt: since } };
    const [stock, plant, product] = await Promise.all([
      this.deps.prisma.stockSummary.findFirst({ where: { shopId, ...after }, select: { id: true } }),
      this.deps.prisma.productPlant.findFirst({ where: { shopId, ...after }, select: { id: true } }),
      this.deps.prisma.product.findFirst({ where: { plants: { some: { shopId } }, ...after }, select: { id: true } }),
    ]);
    return Boolean(stock ?? plant ?? product);
  }

  /** A row per active product the shop stocks, and per product it holds stock of, by SKU. */
  private async rows(shopId: string): Promise<SheetCell[][]> {
    const [plants, summaries] = await Promise.all([
      this.deps.prisma.productPlant.findMany({ where: { shopId, isActive: true, product: { isActive: true } }, select: { productId: true } }),
      this.deps.prisma.stockSummary.findMany({ where: { shopId }, select: { productId: true, currentStock: true, avgCost: true, stockValue: true, lastMovementAt: true } }),
    ]);
    const stockOf = new Map(summaries.map((s) => [s.productId, s]));
    const ids = new Set([...plants.map((p) => p.productId), ...summaries.filter((s) => !new Prisma.Decimal(s.currentStock).isZero()).map((s) => s.productId)]);
    const products = await this.deps.prisma.product.findMany({
      where: { id: { in: [...ids] } },
      orderBy: { productCode: 'asc' },
      select: { id: true, productCode: true, description: true, category: true, uom: true, hsnCode: true },
    });
    return products.map((p) => {
      const s = stockOf.get(p.id);
      return [p.productCode, p.description, p.category, p.uom, p.hsnCode ?? '', sheetNumber(s?.currentStock), sheetNumber(s?.avgCost), sheetNumber(s?.stockValue), sheetTime(s?.lastMovementAt)];
    });
  }

  private async write(access: GoogleSheetsAccess, sync: SheetsSync, rows: SheetCell[][], call: GoogleSheetsCall): Promise<void> {
    const tab = await findOrAddTab(access, sync.spreadsheetId, sync.sheet, call);
    const column = await readValues(access, sync.spreadsheetId, `${a1Sheet(sync.sheet)}!A:A`, call);
    checkHeader(column, STOCK_COLUMNS[0], sync.sheet);
    const last = columnLetters(STOCK_COLUMNS.length);
    const used = rows.length + 1;
    await growTab(access, sync.spreadsheetId, tab, { rows: used, columns: STOCK_COLUMNS.length }, call);
    await writeValues(access, sync.spreadsheetId, [{ range: `${a1Sheet(sync.sheet)}!A1:${last}${used}`, values: [[...STOCK_COLUMNS], ...rows] }], call);
    // Rows of products no longer stocked, left below the new last row.
    if (column.length > used) await clearValues(access, sync.spreadsheetId, `${a1Sheet(sync.sheet)}!A${used + 1}:${last}${column.length}`, call);
  }
}
