import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '@/prisma/prisma.service';

/** The Google Sheets syncs' actions (#195): each run of a sync is one job, which reads what changed itself. */
export const SHEETS_INVOICES_ACTION = 'google-sheets.invoices.sync';
export const SHEETS_STOCK_ACTION = 'google-sheets.stock.sync';
export const SHEETS_PRODUCTS_ACTION = 'google-sheets.products.import';

/**
 * An IntegrationLink entity that is a lease, not a link: while a job of a sync holds it, no other job
 * of that sync writes to its tab. Its localId is the sync, its externalId "lease:{sync}".
 */
export const SHEETS_LEASE = 'google-sheets:lease';
/** A lease older than this is taken over: its job is gone (each job's calls are bounded well under it). */
export const SHEETS_LEASE_MS = 5 * 60_000;
/** A change is written once it is this old, as the dispatcher waits: its transaction has committed. */
export const SHEETS_SETTLE_MS = 60_000;

/** A Google Sheets sync as its job reads it. */
export type SheetsSync = {
  readonly id: string;
  readonly connectionId: string;
  readonly createdById: string | null;
  readonly cursorAt: Date | null;
  readonly cursorId: string | null;
  readonly spreadsheetId: string;
  readonly sheet: string;
  readonly shopId: string | null;
};

/** The run's sync, only if it is one of the company's and keeps a spreadsheet. */
export async function sheetsSync(prisma: PrismaService, companyId: string, syncId: string | undefined): Promise<SheetsSync | null> {
  if (!syncId) return null;
  const row = await prisma.integrationSync.findFirst({
    where: { id: syncId, companyId },
    select: { id: true, connectionId: true, createdById: true, cursorAt: true, cursorId: true, options: true },
  });
  const options = (row?.options ?? {}) as { spreadsheetId?: unknown; sheet?: unknown; shopId?: unknown };
  if (!row || typeof options.spreadsheetId !== 'string' || typeof options.sheet !== 'string') return null;
  return {
    id: row.id,
    connectionId: row.connectionId,
    createdById: row.createdById,
    cursorAt: row.cursorAt,
    cursorId: row.cursorId,
    spreadsheetId: options.spreadsheetId,
    sheet: options.sheet,
    shopId: typeof options.shopId === 'string' ? options.shopId : null,
  };
}

/** Another job of the sync holds its lease: tried again later. */
export class SheetsBusy extends Error {
  constructor() {
    super('another run of this sync is writing to the sheet; tried again later');
    this.name = 'SheetsBusy';
  }
}

/**
 * Runs `work` holding the sync's lease, so two jobs of one sync (a retry and the next run) never write
 * the same tab at once: a row is then appended once, and a tab is never rewritten by two jobs. The
 * lease is a row: made, or taken over once stale, and deleted when the work ends, whatever happened.
 */
export async function withSheetsLease<T>(prisma: PrismaService, companyId: string, sync: Pick<SheetsSync, 'id' | 'connectionId'>, work: () => Promise<T>, now: () => Date = () => new Date()): Promise<T> {
  const holder = randomUUID();
  const key = { connectionId: sync.connectionId, entity: SHEETS_LEASE, localId: sync.id };
  let held = false;
  try {
    await prisma.integrationLink.create({ data: { companyId, ...key, externalId: `lease:${sync.id}`, detail: { holder } } });
    held = true;
  } catch (err) {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') throw err;
    const taken = await prisma.integrationLink.updateMany({
      where: { ...key, updatedAt: { lt: new Date(now().getTime() - SHEETS_LEASE_MS) } },
      data: { detail: { holder }, updatedAt: now() },
    });
    held = taken.count === 1;
  }
  if (!held) throw new SheetsBusy();
  try {
    return await work();
  } finally {
    // Only this job's lease: one taken over meanwhile belongs to the job that took it.
    await prisma.integrationLink.deleteMany({ where: { ...key, detail: { path: ['holder'], equals: holder } } });
  }
}

/** A decimal as a sheet keeps it: a number, rounded as stored. */
export const sheetNumber = (value: Prisma.Decimal.Value | null | undefined): number => Number(new Prisma.Decimal(value ?? 0).toFixed(4));
/** A date as a sheet shows it: YYYY-MM-DD. */
export const sheetDate = (value: Date | null | undefined): string => (value ? value.toISOString().slice(0, 10) : '');
/** A moment as a sheet shows it, in UTC: YYYY-MM-DD HH:MM. */
export const sheetTime = (value: Date | null | undefined): string => (value ? `${value.toISOString().slice(0, 16).replace('T', ' ')} UTC` : '');
