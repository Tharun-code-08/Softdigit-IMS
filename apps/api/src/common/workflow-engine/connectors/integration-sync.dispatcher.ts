import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { OutboxService } from '@/common/event-platform/outbox.service';
import { TenantContext } from '@/common/tenant/tenant-context';
import { runJobAsCompany } from '@/common/tenant/job-tenant';
import { PrismaService } from '@/prisma/prisma.service';
import { FeatureFlagsService } from '../ops/feature-flags.service';
import { CONNECTOR_EVENT } from './connector-runner.consumer';
import { SHOPIFY_INVOICE_ACTION } from '@/common/integrations/shopify/shopify-invoice-orders';
import { SHOPIFY_ORDERS_ACTION } from '@/common/integrations/shopify/shopify-orders';
import { WOO_INVOICE_ACTION } from '@/common/integrations/woocommerce/woocommerce-invoice-orders';
import { ZOHO_INVOICE_ACTION } from '@/common/integrations/zoho/zoho-invoices';
import { RAZORPAY_PAYMENT_LINK_ACTION } from '@/common/integrations/razorpay/razorpay-payment-links';
import { RAZORPAY_PAYMENTS_ACTION } from '@/common/integrations/razorpay/razorpay-payments';
import { RAZORPAY_STATEMENT_ACTION } from '@/common/integrations/razorpay/razorpay-settlements';
import { WOO_ORDERS_ACTION } from '@/common/integrations/woocommerce/woocommerce-orders';
import { SHEETS_INVOICES_ACTION, SHEETS_PRODUCTS_ACTION, SHEETS_STOCK_ACTION } from '@/common/integrations/google-sheets/google-sheets-syncs';
import { SHOPIFY_INVENTORY_ACTION, SHOPIFY_PRODUCT_ACTION } from './shopify-actions';
import { WOO_INVENTORY_ACTION, WOO_PRODUCT_ACTION } from './woocommerce-actions';

/** Records one run queues for one sync; a full batch makes the sync due again at once, to catch up. */
export const SYNC_BATCH = 100;
/** Syncs one dispatcher tick handles; the rest wait for the next tick. */
export const SYNCS_PER_TICK = 25;
/**
 * A change is sent once it is this old. A row's change time is set when its
 * transaction starts, so a cursor that moved on at once could pass a row whose
 * transaction commits later; waiting a minute leaves time for it to commit.
 */
export const SYNC_SETTLE_MS = 60_000;

type DueSync = {
  id: string;
  company_id: string;
  connection_id: string;
  name: string;
  entity: string;
  path: string | null;
  body: Prisma.JsonValue | null;
  options: Prisma.JsonValue | null;
  interval_minutes: number;
  version: number;
  cursor_at: Date | null;
  cursor_id: string | null;
};

/** A changed record: its cursor position, and what its event carries for the connector. */
type Changed = { id: string; updatedAt: Date; fields: Record<string, unknown> };
type Tx = Prisma.TransactionClient;
/** The rows after the cursor, oldest change first: a filter on (updatedAt, id). */
type After = { OR: ({ updatedAt: { gt: Date } } | { updatedAt: Date; id: { gt: string } })[] } | Record<string, never>;

/** What each entity sends, and which connector action sends it. */
type Source = {
  /** For the run's summary: "queued 3 products". */
  readonly noun: string;
  /**
   * Whether a run queues one job, which moves the sync's cursor itself, instead of one per changed
   * record. An inbound sync reads the other system, not our changes: each run queues one import. A
   * Google Sheets sync writes a tab in one job, whatever changed, to keep within Google's quotas.
   */
  readonly perRun?: (kind: string) => boolean;
  /** What a one-job run queues, when it is not the noun: "queued 1 sheet run(s)". */
  readonly perRunNoun?: string;
  /** The action each record is queued to; a syncId, when given, lets the action read the sync as it is when it runs. */
  action(sync: DueSync, connection: string, kind: string): { actionType: string; params: Record<string, unknown>; syncId?: string } | { problem: string };
  read(tx: Tx, sync: DueSync, after: After, settled: Date): Promise<Changed[]>;
};

const stockOptions = (sync: DueSync) => (sync.options ?? {}) as { shopId?: string; locationId?: string };
/** A Zoho Books invoice sync's shops, when it names some: only their invoices go. */
const invoiceShops = (sync: DueSync) => {
  const ids = ((sync.options ?? {}) as { shopIds?: unknown }).shopIds;
  return Array.isArray(ids) && ids.length && ids.every((id) => typeof id === 'string') ? (ids as string[]) : null;
};
const NOTHING_CHANGED: Changed[] = [];
const ALWAYS = () => true;
const SHEETS = (kind: string) => kind === 'GOOGLE_SHEETS';

const SOURCES: Record<string, Source> = {
  // Invoices: to a REST connection as webhooks with the sync's path and body template; to Shopify or WooCommerce as orders;
  // to Zoho Books as invoices, with the sync's tax map (read again when it runs, so a retry after a fix uses the fix),
  // from the shops it names, if it names some; to Razorpay as payment links, with the sync's notify and expiry options;
  // to a Google Sheets tab as rows, in one job per run.
  invoice: {
    noun: 'invoice(s)',
    perRun: SHEETS,
    perRunNoun: 'sheet run(s)',
    action: (sync, connection, kind) =>
      kind === 'GOOGLE_SHEETS'
        ? { actionType: SHEETS_INVOICES_ACTION, params: { connection } }
        : kind === 'RAZORPAY'
        ? { actionType: RAZORPAY_PAYMENT_LINK_ACTION, params: { connection }, syncId: sync.id }
        : kind === 'ZOHO_BOOKS'
        ? { actionType: ZOHO_INVOICE_ACTION, params: { connection, taxes: ((sync.options ?? {}) as { taxes?: Record<string, string> }).taxes ?? {} }, syncId: sync.id }
        : kind === 'SHOPIFY' || kind === 'WOOCOMMERCE'
        ? { actionType: kind === 'SHOPIFY' ? SHOPIFY_INVOICE_ACTION : WOO_INVOICE_ACTION, params: { connection } }
        : {
            actionType: 'webhook',
            params: { connection, ...(sync.path ? { path: sync.path } : {}), ...(sync.body ? { body: sync.body as Record<string, unknown> } : {}) },
          },
    read: async (tx, sync, after, settled) =>
      (
        await tx.invoiceHeader.findMany({
          where: { shop: { companyId: sync.company_id }, ...(invoiceShops(sync) ? { shopId: { in: invoiceShops(sync)! } } : {}), ...after, updatedAt: { lte: settled } },
          orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
          take: SYNC_BATCH,
          select: { id: true, invoiceNumber: true, customerId: true, updatedAt: true },
        })
      ).map((i) => ({ id: i.id, updatedAt: i.updatedAt, fields: { invoiceId: i.id, invoiceNumber: i.invoiceNumber, customerId: i.customerId } })),
  },
  // The company's products (those with a plant in one of its shops) to Shopify or WooCommerce; from a Google
  // Sheets tab, in one import per run.
  product: {
    noun: 'product(s)',
    perRun: SHEETS,
    perRunNoun: 'sheet run(s)',
    action: (_sync, connection, kind) =>
      kind === 'GOOGLE_SHEETS'
        ? { actionType: SHEETS_PRODUCTS_ACTION, params: { connection } }
        : { actionType: kind === 'WOOCOMMERCE' ? WOO_PRODUCT_ACTION : SHOPIFY_PRODUCT_ACTION, params: { connection } },
    read: async (tx, sync, after, settled) =>
      (
        await tx.product.findMany({
          where: { plants: { some: { shop: { companyId: sync.company_id } } }, ...after, updatedAt: { lte: settled } },
          orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
          take: SYNC_BATCH,
          select: { id: true, updatedAt: true },
        })
      ).map((p) => ({ id: p.id, updatedAt: p.updatedAt, fields: { productId: p.id } })),
  },
  // Stock in the sync's shop, to its Shopify location or its WooCommerce store: each movement updates the shop's stock row.
  // To a Google Sheets tab, rewritten in one job per run when the shop's stock changed.
  stock: {
    noun: 'stock level(s)',
    perRun: SHEETS,
    perRunNoun: 'sheet run(s)',
    action: (sync, connection, kind) => {
      const { shopId, locationId } = stockOptions(sync);
      if (kind === 'GOOGLE_SHEETS') return shopId ? { actionType: SHEETS_STOCK_ACTION, params: { connection } } : { problem: 'its shop is not set' };
      // A WooCommerce store keeps one stock count per product: the sync names only the shop.
      if (kind === 'WOOCOMMERCE') return shopId ? { actionType: WOO_INVENTORY_ACTION, params: { connection } } : { problem: 'its shop is not set' };
      return shopId && locationId ? { actionType: SHOPIFY_INVENTORY_ACTION, params: { connection, locationId } } : { problem: 'its shop and location are not set' };
    },
    read: async (tx, sync, after, settled) =>
      (
        await tx.stockSummary.findMany({
          where: { shopId: stockOptions(sync).shopId, shop: { companyId: sync.company_id }, ...after, updatedAt: { lte: settled } },
          orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
          take: SYNC_BATCH,
          select: { id: true, productId: true, shopId: true, updatedAt: true },
        })
      ).map((s) => ({ id: s.id, updatedAt: s.updatedAt, fields: { productId: s.productId, shopId: s.shopId } })),
  },
  // Orders in from Shopify or WooCommerce: one import per run, into the sync's shop.
  order: {
    noun: 'import(s)',
    perRun: ALWAYS,
    action: (sync, connection, kind) => {
      const { shopId } = stockOptions(sync);
      if (!shopId) return { problem: 'its shop is not set' };
      return { actionType: kind === 'WOOCOMMERCE' ? WOO_ORDERS_ACTION : SHOPIFY_ORDERS_ACTION, params: { connection, shopId } };
    },
    read: async () => NOTHING_CHANGED,
  },
  // Captured payments in from Razorpay, against their invoices: one import per run.
  payment: {
    noun: 'import(s)',
    perRun: ALWAYS,
    action: (_sync, connection, kind) => (kind === 'RAZORPAY' ? { actionType: RAZORPAY_PAYMENTS_ACTION, params: { connection } } : { problem: `${kind} has no payments to import` }),
    read: async () => NOTHING_CHANGED,
  },
  // The Razorpay account's statement (payments, refunds, settlements, fees) into its clearing bank account: one import per run.
  settlement: {
    noun: 'import(s)',
    perRun: ALWAYS,
    action: (sync, connection, kind) => {
      const { bankAccountId } = (sync.options ?? {}) as { bankAccountId?: string };
      if (kind !== 'RAZORPAY') return { problem: `${kind} has no settlements to import` };
      return bankAccountId ? { actionType: RAZORPAY_STATEMENT_ACTION, params: { connection, bankAccountId } } : { problem: 'its bank account is not set' };
    },
    read: async () => NOTHING_CHANGED,
  },
};

/**
 * Runs scheduled syncs (E17, #195). For each due sync it queues one connector
 * event per record changed since the sync's cursor, through the outbox, and
 * moves the cursor in the same transaction: a change is queued once, and the
 * connector runner then does what it does for any connector (entitlement,
 * rate limit, egress, credentials, retries, execution history).
 *
 * Invoices go to a REST connection as webhooks; products and stock levels go
 * to a Shopify or WooCommerce connection through its adapter. An order sync queues
 * one import of the store's new orders (Shopify or WooCommerce) per run, and a
 * Google Sheets sync one job per run, which reads what changed itself.
 *
 * A sync row is claimed FOR UPDATE SKIP LOCKED and only while still due, so
 * several API instances never queue the same changes twice.
 */
@Injectable()
export class IntegrationSyncDispatcher {
  private readonly logger = new Logger(IntegrationSyncDispatcher.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly features: FeatureFlagsService,
  ) {}

  /** Handles every due sync, each as its own company. Returns how many records were queued. */
  async dispatchDue(now: Date = new Date()): Promise<number> {
    const due = await TenantContext.runWithSystemAccess(() =>
      this.prisma.integrationSync.findMany({
        where: { enabled: true, nextRunAt: { lte: now } },
        orderBy: { nextRunAt: 'asc' },
        take: SYNCS_PER_TICK,
        select: { id: true, companyId: true },
      }),
    );
    let queued = 0;
    for (const sync of due) {
      try {
        queued += await runJobAsCompany('integration-sync', () => sync.companyId, () => this.runOne(sync.id, now), this.logger);
      } catch (err) {
        // One sync's failure must not stop the others; it stays due and is tried on the next tick.
        this.logger.error(`Sync ${sync.id} of company ${sync.companyId} failed: ${(err as Error).message}`);
      }
    }
    return queued;
  }

  /** One sync, inside its company's context. */
  private async runOne(id: string, now: Date): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const [sync] = await tx.$queryRaw<DueSync[]>`
        SELECT id, company_id, connection_id, name, entity, path, body, options, interval_minutes, version, cursor_at, cursor_id
        FROM integration_syncs
        WHERE id = ${id}::uuid AND enabled AND next_run_at <= ${now}
        FOR UPDATE SKIP LOCKED`;
      if (!sync) return 0;
      const later = new Date(now.getTime() + sync.interval_minutes * 60_000);
      const finish = (data: Prisma.IntegrationSyncUpdateInput) => tx.integrationSync.update({ where: { id }, data: { lastRunAt: now, ...data } });
      const nothing = (why: string) => finish({ lastQueued: 0, lastDetail: `${why}; nothing queued`, nextRunAt: later }).then(() => 0);

      // Not entitled: queue nothing and keep the cursor, so the changes go once connectors are enabled.
      if (!(await this.features.isEnabled(sync.company_id, 'connectors'))) return nothing('connectors are not enabled for this company');
      const connection = await tx.integrationConnection.findUnique({ where: { id: sync.connection_id }, select: { name: true, kind: true } });
      if (!connection) return nothing('its connection no longer exists');
      const source = SOURCES[sync.entity];
      if (!source) return nothing(`this release cannot send ${sync.entity}`);
      const action = source.action(sync, connection.name, connection.kind);
      if ('problem' in action) return nothing(action.problem);

      const after: After = sync.cursor_at
        ? { OR: [{ updatedAt: { gt: sync.cursor_at } }, ...(sync.cursor_id ? [{ updatedAt: sync.cursor_at, id: { gt: sync.cursor_id } }] : [])] }
        : {};
      // One job per run, carrying the sync: an import, or a Google Sheets sync; it moves the cursor as it goes.
      const perRun = source.perRun?.(connection.kind) ?? false;
      const rows = perRun
        ? [{ id: sync.id, updatedAt: now, fields: { syncId: sync.id } }]
        : await source.read(tx, sync, after, new Date(now.getTime() - SYNC_SETTLE_MS));
      for (const row of rows) {
        await this.outbox.emit(tx, {
          eventType: CONNECTOR_EVENT,
          eventVersion: 1,
          aggregateType: 'integration-sync',
          aggregateId: sync.id,
          companyId: sync.company_id,
          payload: {
            workflowKey: `sync:${sync.name}`,
            workflowVersion: sync.version,
            // The sync is the "thread": every execution it queues points back to it.
            threadId: sync.id,
            nodeKey: sync.name,
            ...action,
            ...row.fields,
          },
        });
      }
      const last = perRun ? undefined : rows.at(-1);
      await finish({
        ...(last ? { cursorAt: last.updatedAt, cursorId: last.id } : {}),
        lastQueued: rows.length,
        lastDetail: rows.length ? `queued ${rows.length} ${perRun ? (source.perRunNoun ?? source.noun) : source.noun}` : 'no changes',
        // A full batch: more may be waiting, so run again on the next tick. An import catching up says so itself.
        nextRunAt: !perRun && rows.length === SYNC_BATCH ? now : later,
      });
      return rows.length;
    });
  }
}
