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

const isBlank = (cell: SheetCell | undefined) => cell === undefined || cell === null || String(cell).trim() === '';

/**
 * Whether a tab is the sync's to write: it starts with the sync's header (its first column in the first
 * cell), or it is empty. A tab whose first cell is something else, or that holds anything with that cell
 * blank, holds someone else's data, and is never written over. `column` is the tab's column A.
 */
async function assertOurTab(
  access: GoogleSheetsAccess,
  spreadsheetId: string,
  title: string,
  column: readonly (readonly SheetCell[])[],
  first: string,
  call: GoogleSheetsCall,
): Promise<void> {
  const other = (why: string) => new GoogleSheetsError(`the tab "${title}" holds other data (${why}): give the sync an empty tab, or the name of a new one`, false);
  const cell = column[0]?.[0];
  if (!isBlank(cell)) {
    if (String(cell).trim() !== first) throw other(`its first cell is not "${first}"`);
    return;
  }
  // A blank first cell: only an empty tab is the sync's, not data below or beside a blank corner.
  if (column.some((row) => !isBlank(row[0]))) throw other('its first cell is blank, but not the rest of the tab');
  const all = await readValues(access, spreadsheetId, a1Sheet(title), call);
  if (all.some((row) => row.some((c) => !isBlank(c)))) throw other('its first cell is blank, but not the rest of the tab');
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
 *   committed), writes them, and moves the cursor. Drafts are not written.
 * - A row is found again by its invoice's id in column A, so sorting, filtering or adding columns
 *   after the last one does not lose it; a row deleted by hand is added again at the next change.
 * - Exactly once, and never an older state over a newer one: a job reads the invoices, writes them and
 *   moves the cursor while it holds the sync's lease, so two of its jobs never overlap.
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
    const changedAfter = (s: SheetsSync) => ({
      shop: { companyId: ctx.companyId },
      ...(s.cursorAt ? { OR: [{ updatedAt: { gt: s.cursorAt } }, ...(s.cursorId ? [{ updatedAt: s.cursorAt, id: { gt: s.cursorId } }] : [])] } : {}),
      updatedAt: { lte: settled },
    });
    try {
      // Nothing changed: no lease and no call to Google.
      if (!(await this.deps.prisma.invoiceHeader.findFirst({ where: changedAfter(sync), select: { id: true } }))) return { performed: true, detail: 'google sheets: no changed invoices' };
      return await withSheetsLease(this.deps.prisma, ctx.companyId, sync, () => this.run(ctx, account.access, changedAfter, now), this.now);
    } catch (err) {
      return sheetsFailure(err);
    }
  }

  /** Under the lease: the invoices changed since the cursor as it is now, written, and the cursor moved. */
  private async run(ctx: ActionContext, access: GoogleSheetsAccess, changedAfter: (s: SheetsSync) => Prisma.InvoiceHeaderWhereInput, now: Date): Promise<ActionResult> {
    // Read again: a job that held the lease before this one may have moved the cursor.
    const sync = await sheetsSync(this.deps.prisma, ctx.companyId, ctx.syncId);
    if (!sync) return sheetsFinal('no Google Sheets sync to run');
    const invoices = await this.deps.prisma.invoiceHeader.findMany({
      where: changedAfter(sync),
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
    const written = issued.length ? await this.write(access, sync, issued.map(invoiceRow), sheetsCall(this.deps, this.type, ctx)) : { added: 0, updated: 0 };
    const last = invoices[invoices.length - 1];
    await this.deps.prisma.integrationSync.update({
      where: { id: sync.id },
      // A full batch: more may be waiting, so the next tick runs the sync again.
      data: { cursorAt: last.updatedAt, cursorId: last.id, ...(invoices.length === INVOICES_PER_RUN ? { nextRunAt: now } : {}) },
    });
    return { performed: true, detail: `google sheets: "${sync.sheet}": added ${written.added} and updated ${written.updated} invoice row(s)` };
  }

  /** Adds or updates each invoice's row. */
  private async write(access: GoogleSheetsAccess, sync: SheetsSync, rows: SheetCell[][], call: GoogleSheetsCall): Promise<{ added: number; updated: number }> {
    const tab = await findOrAddTab(access, sync.spreadsheetId, sync.sheet, call);
    const column = await readValues(access, sync.spreadsheetId, `${a1Sheet(tab.title)}!A:A`, call);
    await assertOurTab(access, sync.spreadsheetId, tab.title, column, INVOICE_COLUMNS[0], call);
    const at = new Map<string, number>();
    column.forEach((cells, index) => {
      const id = cells[0];
      if (index > 0 && typeof id === 'string' && UUID.test(id.trim())) at.set(id.trim().toLowerCase(), index + 1);
    });
    const last = INVOICE_COLUMNS.length;
    const range = (row: number) => `${a1Sheet(tab.title)}!A${row}:${columnLetters(last)}${row}`;
    const data: { range: string; values: SheetCell[][] }[] = [];
    // The header goes in once, on an empty tab; a header changed by hand is left as it is.
    if (isBlank(column[0]?.[0])) data.push({ range: range(1), values: [[...INVOICE_COLUMNS]] });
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
/** Rows a stock write sends per range; writeValues sends a few ranges per request. */
export const STOCK_ROWS_PER_RANGE = 500;
/**
 * A stock sync's cursorId once it has written its tab: the sync's own id (the column holds ids). Until then (a new
 * sync, or one reset, whose cursorId is null), a run writes the tab whatever changed.
 */
export const stockWritten = (sync: Pick<SheetsSync, 'id'>) => sync.id;

/**
 * One shop's stock to a Google Sheets tab (#195): the tab is rewritten whole, a row per product the
 * shop stocks (and any other it holds stock of), by SKU, on the sync's first run (and after a reset)
 * and then whenever the shop's stock, its products or their assignment to it changed since the last.
 *
 * - The rows are written over the old ones and any left below are cleared after, so the tab is
 *   never empty in between.
 * - A job reads the stock, rewrites the tab and moves the cursor while it holds the sync's lease, so
 *   two of its jobs never rewrite the tab at once, nor an older state over a newer one.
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
    const unchanged = async (s: SheetsSync) => s.cursorId === stockWritten(s) && s.cursorAt !== null && !(await this.changedSince(shop.id, s.cursorAt));
    const quiet: ActionResult = { performed: true, detail: `google sheets: no stock changes in shop ${shop.shopNumber}` };
    try {
      // Nothing changed since the tab was written: no lease and no call to Google.
      if (await unchanged(sync)) return quiet;
      return await withSheetsLease(
        this.deps.prisma,
        ctx.companyId,
        sync,
        async () => {
          // Read again: a job that held the lease before this one may have written the tab already.
          const current = await sheetsSync(this.deps.prisma, ctx.companyId, ctx.syncId);
          if (!current) return sheetsFinal('no Google Sheets stock sync to run');
          if (await unchanged(current)) return quiet;
          const rows = await this.rows(shop.id);
          if (rows.length + 1 > MAX_SHEET_ROWS) return sheetsFinal(`shop ${shop.shopNumber} stocks more than ${MAX_SHEET_ROWS - 1} products, more than one tab holds`);
          await this.write(account.access, current, rows, sheetsCall(this.deps, this.type, ctx));
          // From a minute ago: a change committed late, with an earlier time, is still seen by the next run.
          await this.deps.prisma.integrationSync.update({ where: { id: sync.id }, data: { cursorAt: settled, cursorId: stockWritten(sync) } });
          return { performed: true, detail: `google sheets: "${current.sheet}": wrote ${rows.length} product(s) of shop ${shop.shopNumber}` };
        },
        this.now,
      );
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
    const sheet = a1Sheet(tab.title);
    const column = await readValues(access, sync.spreadsheetId, `${sheet}!A:A`, call);
    await assertOurTab(access, sync.spreadsheetId, tab.title, column, STOCK_COLUMNS[0], call);
    const last = columnLetters(STOCK_COLUMNS.length);
    const all: SheetCell[][] = [[...STOCK_COLUMNS], ...rows];
    const used = all.length;
    await growTab(access, sync.spreadsheetId, tab, { rows: used, columns: STOCK_COLUMNS.length }, call);
    // A range per few hundred rows, so a large shop's tab goes in a few requests Google accepts.
    const ranges: { range: string; values: SheetCell[][] }[] = [];
    for (let i = 0; i < used; i += STOCK_ROWS_PER_RANGE) {
      const chunk = all.slice(i, i + STOCK_ROWS_PER_RANGE);
      ranges.push({ range: `${sheet}!A${i + 1}:${last}${i + chunk.length}`, values: chunk });
    }
    await writeValues(access, sync.spreadsheetId, ranges, call);
    // Rows of products no longer stocked, left below the new last row.
    if (column.length > used) await clearValues(access, sync.spreadsheetId, `${sheet}!A${used + 1}:${last}${column.length}`, call);
  }
}
