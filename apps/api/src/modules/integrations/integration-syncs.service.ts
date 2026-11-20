import { aKind } from '../../common/integrations/connection-kinds';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma, type IntegrationSync } from '@prisma/client';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { requireTenantCompanyId } from '../../common/config/config-resolver.service';
import { shopGstins } from '../../common/utils/gst-supply-type';
import { assertIntegrationLimit, syncLimit } from '../../common/integrations/integration-limits';
import { SHOPIFY_LOCATION_ID } from '../../common/integrations/shopify/shopify-catalog';
import { spreadsheetIdOf } from '../../common/integrations/google-sheets/google-sheets-api';
import type { RequestUser } from '../../common/types/request-user';
import { templateIssues } from '../../common/workflow-engine/plugins/payload-template';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { plaintextCredentialFindings, SECRET_NAME } from '../secret-vault/secret-vault.service';

/**
 * What a sync may push, by its connection's kind; the first is the default.
 * Each entity names the records the dispatcher reads: changed invoices
 * (webhooks to a REST API), changed products, or changed stock in one shop
 * (the Shopify adapter, #195). An order sync reads the store instead: its new
 * orders (Shopify or WooCommerce) become sales orders. A Google Sheets sync keeps a tab of a
 * spreadsheet: a row per invoice, the stock of one shop, or the products typed into it.
 */
export const SYNC_ENTITIES: Readonly<Record<string, readonly SyncEntity[]>> = {
  REST: ['invoice'],
  SHOPIFY: ['product', 'stock', 'order', 'invoice'],
  WOOCOMMERCE: ['product', 'stock', 'order', 'invoice'],
  ZOHO_BOOKS: ['invoice'],
  RAZORPAY: ['invoice', 'payment', 'settlement'],
  GOOGLE_SHEETS: ['invoice', 'stock', 'product'],
};
export type SyncEntity = 'invoice' | 'product' | 'stock' | 'order' | 'payment' | 'settlement';

/**
 * Syncs that write into the books do it as the user who created them, so whoever defines one must be
 * allowed to make those records over the API too (any one of the permissions listed): a Razorpay
 * payment sync records payment receipts, a settlement sync imports bank statement lines, a Google
 * Sheets product sync makes and changes products. Checked when a sync is created and whenever its
 * definition changes (pointing a product sync at another spreadsheet, say); the import checks its
 * creator on every run.
 */
export const SYNC_PERMISSIONS: Readonly<Record<string, readonly string[]>> = {
  'RAZORPAY:payment': ['shop:write', 'billing:write'],
  'RAZORPAY:settlement': ['accounting:bank'],
  'GOOGLE_SHEETS:product': ['product:write'],
};

function assertMayDefine(user: RequestUser, kind: string, entity: SyncEntity) {
  const needs = SYNC_PERMISSIONS[`${kind}:${entity}`];
  if (!needs || needs.some((p) => holdsPermission(user.permissions ?? [], p))) return;
  throw new ForbiddenException({ code: 'SYNC_FORBIDDEN', message: `A ${kind} ${entity} sync writes into the books as the user who made it, so defining one needs ${needs.join(' or ')}` });
}

/**
 * A stock sync's options: whose stock it sends, and for Shopify the location it goes to (a
 * WooCommerce store keeps one count per product). An order sync's: the shop its sales orders are
 * made in.
 */
export type StockSyncOptions = { shopId: string; locationId: string };
export type ShopSyncOptions = { shopId: string };
/**
 * A Zoho Books invoice sync's settings: its tax map, "intra:18" or "inter:18" (the supply and the GST
 * rate) to a Zoho tax id; and the shops whose invoices it sends, every shop when none are named.
 */
export type ZohoInvoiceSyncOptions = { taxes: Record<string, string>; shopIds?: string[] };
/** At most this many shops in a Zoho Books invoice sync's filter. */
export const ZOHO_SYNC_MAX_SHOPS = 50;
export type OrderSyncOptions = ShopSyncOptions;
/** A Razorpay settlement sync's options: the company's bank account that stands for the Razorpay balance (its clearing account). */
export type SettlementSyncOptions = { bankAccountId: string };
/**
 * A Razorpay invoice sync's options (#195): whether Razorpay texts or emails each payment link to the
 * customer (and reminds them), and how many days a link stays open. Without them a link is made and
 * nobody is told; it stays open until paid or cancelled.
 */
export type RazorpayInvoiceSyncOptions = { notifySms?: boolean; notifyEmail?: boolean; expireDays?: number };
/**
 * A Google Sheets sync's options (#195): the spreadsheet (its id, or its address), and the tab it keeps,
 * made when missing. A stock sync names the shop whose stock it writes; a product sync the shop new
 * products are stocked in.
 */
export type GoogleSheetsSyncOptions = { spreadsheetId: string; sheet: string; shopId?: string };
/** The tab a Google Sheets sync keeps when its options name none. */
export const GOOGLE_SHEETS_DEFAULT_TAB: Readonly<Record<string, string>> = { invoice: 'Invoices', stock: 'Stock', product: 'Products' };

/** The longest a Razorpay payment link may stay open, as a sync sets it. */
export const RAZORPAY_MAX_EXPIRE_DAYS = 180;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const SYNC_INTERVAL_MINUTES = { min: 5, max: 1440 } as const;

export type SyncInput = {
  connection?: string;
  entity?: string;
  path?: string | null;
  body?: Record<string, unknown> | null;
  intervalMinutes?: number;
  enabled?: boolean;
  /** On create: "now" (default) sends only records changed from now on; "all" sends every record first. */
  startFrom?: 'now' | 'all';
  /** A stock sync's { shopId, locationId }, an order sync's { shopId }; no other entity takes options. */
  options?: Record<string, unknown> | null;
};

/** Where the next run starts: "all", "now", or an ISO date/time (changes after it). */
export type SyncResetInput = { from?: string };

const invalid = (code: string, message: string) => new BadRequestException({ code, message });

/**
 * A Zoho Books invoice sync's tax map, checked and keyed as the sync reads it ("intra:18", never
 * "intra:18.0"). Every GST rate the company invoices needs its Zoho tax, for intra- and for
 * inter-state supply: the sync never guesses one.
 */
export function razorpayInvoiceOptions(options: unknown): RazorpayInvoiceSyncOptions | null {
  if (options == null) return null;
  const shape = `A Razorpay invoice sync's options are { notifySms?, notifyEmail?, expireDays? }: whether Razorpay sends the link to the customer, and the days (1 to ${RAZORPAY_MAX_EXPIRE_DAYS}) it stays open`;
  if (typeof options !== 'object' || Array.isArray(options)) throw invalid('BAD_SYNC', shape);
  const { notifySms, notifyEmail, expireDays, ...rest } = options as Record<string, unknown>;
  if (Object.keys(rest).length) throw invalid('BAD_SYNC', `options has no setting ${Object.keys(rest).join(', ')}`);
  for (const [key, value] of [['notifySms', notifySms], ['notifyEmail', notifyEmail]] as const) {
    if (value !== undefined && typeof value !== 'boolean') throw invalid('BAD_SYNC', `options.${key} is true or false; ${shape}`);
  }
  if (expireDays !== undefined && (!Number.isInteger(expireDays) || (expireDays as number) < 1 || (expireDays as number) > RAZORPAY_MAX_EXPIRE_DAYS)) {
    throw invalid('BAD_SYNC', `options.expireDays is a whole number of days from 1 to ${RAZORPAY_MAX_EXPIRE_DAYS}`);
  }
  return {
    ...(notifySms !== undefined ? { notifySms: notifySms as boolean } : {}),
    ...(notifyEmail !== undefined ? { notifyEmail: notifyEmail as boolean } : {}),
    ...(expireDays !== undefined ? { expireDays: expireDays as number } : {}),
  };
}

export function zohoInvoiceOptions(options: unknown): ZohoInvoiceSyncOptions {
  const shape =
    'A Zoho Books invoice sync needs options { taxes, shopIds? }: for each GST rate, "intra:18" and "inter:18" to the Zoho tax to use (GET /integrations/connections/:name/zoho-taxes)';
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw invalid('BAD_SYNC', shape);
  const { taxes, shopIds, ...rest } = options as Record<string, unknown>;
  if (Object.keys(rest).length) throw invalid('BAD_SYNC', `options has no setting ${Object.keys(rest).join(', ')}`);
  if (!taxes || typeof taxes !== 'object' || Array.isArray(taxes)) throw invalid('BAD_SYNC', shape);
  const entries = Object.entries(taxes as Record<string, unknown>);
  if (entries.length > 40) throw invalid('BAD_SYNC', 'options.taxes takes at most 40 rates');
  const map: Record<string, string> = {};
  for (const [key, value] of entries) {
    const m = /^(intra|inter):(\d{1,2}(?:\.\d{1,4})?)$/.exec(key);
    if (!m) throw invalid('BAD_SYNC', `options.taxes key ${key} is not "intra:<rate>" or "inter:<rate>"`);
    if (typeof value !== 'string' || !/^\d{1,32}$/.test(value)) throw invalid('BAD_SYNC', `options.taxes["${key}"] must be a Zoho tax id`);
    map[`${m[1]}:${Number(Number(m[2]).toFixed(4))}`] = value;
  }
  if (shopIds === undefined || shopIds === null) return { taxes: map };
  if (!Array.isArray(shopIds) || !shopIds.length || shopIds.some((id) => typeof id !== 'string' || !UUID.test(id))) {
    throw invalid('BAD_SYNC', "options.shopIds must list this company's shops by id (leave it out for every shop)");
  }
  const ids = [...new Set((shopIds as string[]).map((id) => id.toLowerCase()))];
  if (ids.length > ZOHO_SYNC_MAX_SHOPS) throw invalid('BAD_SYNC', `options.shopIds takes at most ${ZOHO_SYNC_MAX_SHOPS} shops`);
  return { taxes: map, shopIds: ids };
}

/**
 * A company's scheduled syncs (E17, #195): every intervalMinutes, each invoice
 * changed since the last run is queued to a connection as a connector webhook,
 * with the sync's body template. The dispatcher (IntegrationSyncDispatcher)
 * does the queuing; this service owns the definitions.
 */
@Injectable()
export class IntegrationSyncsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private view(row: IntegrationSync & { connection: { name: string } }) {
    const { connection, connectionId: _c, companyId: _co, cursorId: _ci, ...rest } = row;
    return { ...rest, connection: connection.name };
  }

  private async find(name: string) {
    const companyId = requireTenantCompanyId();
    const row = await this.prisma.integrationSync.findUnique({ where: { companyId_name: { companyId, name } }, include: { connection: { select: { name: true } } } });
    if (!row) throw new NotFoundException(`No sync named ${name}`);
    return row;
  }

  /**
   * Checks a definition as it will be stored, and resolves its connection. A Zoho Books invoice sync's
   * shops, and a settlement sync's clearing account, are checked when its definition is new or changes,
   * so it can always be switched off.
   */
  private async validate(companyId: string, input: Required<Pick<SyncInput, 'connection' | 'intervalMinutes'>> & SyncInput, selfId?: string, definitionChanged = true) {
    const connection = await this.prisma.integrationConnection.findUnique({ where: { companyId_name: { companyId, name: input.connection } }, select: { id: true, name: true, kind: true } });
    if (!connection) throw invalid('UNKNOWN_CONNECTION', `No connection named ${input.connection}`);
    const allowed = SYNC_ENTITIES[connection.kind] ?? [];
    if (!allowed.length) throw invalid('BAD_SYNC', `${aKind(connection.kind).replace(/^a/, 'A')} connection takes no syncs`);
    const entity = (input.entity ?? allowed[0]) as SyncEntity;
    if (!allowed.includes(entity)) throw invalid('BAD_SYNC', `entity must be one of ${allowed.join(', ')} for a ${connection.kind} connection`);
    const { min, max } = SYNC_INTERVAL_MINUTES;
    if (!Number.isInteger(input.intervalMinutes) || input.intervalMinutes < min || input.intervalMinutes > max) {
      throw invalid('BAD_SYNC', `intervalMinutes must be a whole number from ${min} to ${max}`);
    }
    // The adapter maps a Shopify sync's records itself; a path and body template are for webhooks.
    if (connection.kind !== 'REST' && (input.path != null || input.body != null)) throw invalid('BAD_SYNC', `A ${connection.kind} sync takes no path or body`);
    if (input.path != null) {
      if (typeof input.path !== 'string' || !input.path.startsWith('/') || input.path.length > 500) throw invalid('BAD_SYNC', 'path must start with "/"');
      const found = plaintextCredentialFindings({ url: `https://connection.invalid${input.path}` });
      if (found.length) throw invalid('PLAINTEXT_CREDENTIAL', `Store credentials in the secret vault and refer to them in the connection's headers: ${found.join(', ')}`);
    }
    if (input.body != null) {
      const issues = templateIssues(input.body);
      if (issues.length) throw new BadRequestException({ code: issues[0].code, message: issues.map((i) => i.message).join('; ') });
    }
    let options: StockSyncOptions | ShopSyncOptions | ZohoInvoiceSyncOptions | RazorpayInvoiceSyncOptions | SettlementSyncOptions | GoogleSheetsSyncOptions | null = null;
    if (connection.kind === 'GOOGLE_SHEETS') options = await this.googleSheetsOptions(companyId, connection.id, entity, input.options, selfId);
    else if (entity === 'stock' && connection.kind === 'WOOCOMMERCE') {
      options = await this.shopOption(companyId, input.options, 'A WooCommerce stock sync needs options { shopId }: the shop whose stock it sends');
      // One count per product in the store: two stock syncs would overwrite each other.
      const other = await this.prisma.integrationSync.findFirst({ where: { connectionId: connection.id, entity: 'stock', ...(selfId ? { id: { not: selfId } } : {}) }, select: { name: true } });
      if (other) throw invalid('BAD_SYNC', `A WooCommerce store keeps one stock count per product, and sync ${other.name} already sends this store's stock`);
    } else if (entity === 'stock') options = await this.stockOptions(companyId, input.options);
    else if (entity === 'order') options = await this.shopOption(companyId, input.options, 'An order sync needs options { shopId }: the shop its sales orders are made in');
    else if (entity === 'invoice' && connection.kind === 'ZOHO_BOOKS') {
      options = zohoInvoiceOptions(input.options);
      if (definitionChanged) options = await this.zohoShops(companyId, options);
    }
    else if (entity === 'invoice' && connection.kind === 'RAZORPAY') options = razorpayInvoiceOptions(input.options);
    else if (entity === 'settlement') options = definitionChanged ? await this.clearingAccount(companyId, input.options) : (input.options as SettlementSyncOptions);
    else if (input.options != null) throw invalid('BAD_SYNC', 'options are for a stock, order or settlement sync, a Zoho Books or Razorpay invoice sync, or a Google Sheets sync, only');
    return { entity, connection: { id: connection.id, name: connection.name, kind: connection.kind }, options };
  }

  /**
   * A Zoho Books invoice sync's shops: each one of the company's, and all under one GSTIN, since a Zoho
   * organization keeps one GST registration's books. Without a filter, the company's shops must be.
   */
  private async zohoShops(companyId: string, options: ZohoInvoiceSyncOptions): Promise<ZohoInvoiceSyncOptions> {
    const shops = await this.prisma.shop.findMany({ where: { companyId }, select: { id: true, taxId: true } });
    const unknown = (options.shopIds ?? []).filter((id) => !shops.some((s) => s.id === id));
    if (unknown.length) throw invalid('BAD_SYNC', `options.shopIds names ${unknown.join(', ')}, not one of this company's shops`);
    const chosen = options.shopIds ? shops.filter((s) => options.shopIds!.includes(s.id)) : shops;
    const gstins = shopGstins(chosen);
    if (gstins.length > 1) {
      throw invalid(
        'BAD_SYNC',
        options.shopIds
          ? `options.shopIds names shops under more than one GSTIN (${gstins.join(', ')}), and a Zoho Books organization keeps one GSTIN's books`
          : `This company's shops are under more than one GSTIN (${gstins.join(', ')}): name the shops of one in options.shopIds, as a Zoho Books organization keeps one GSTIN's books`,
      );
    }
    return options;
  }

  /**
   * A Google Sheets sync's spreadsheet, tab and shop. One tab is kept by one sync: two would overwrite
   * each other's rows.
   */
  private async googleSheetsOptions(companyId: string, connectionId: string, entity: SyncEntity, options: unknown, selfId?: string): Promise<GoogleSheetsSyncOptions> {
    const needsShop = entity !== 'invoice';
    const shape = `A Google Sheets ${entity} sync needs options { spreadsheet, sheet?${needsShop ? ', shopId' : ''} }: the spreadsheet's address or id, the tab (default "${GOOGLE_SHEETS_DEFAULT_TAB[entity]}")${
      entity === 'stock' ? ', and the shop whose stock it writes' : entity === 'product' ? ', and the shop new products are stocked in' : ''
    }`;
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw invalid('BAD_SYNC', shape);
    const { spreadsheet, spreadsheetId, sheet, shopId, ...rest } = options as Record<string, unknown>;
    if (Object.keys(rest).length) throw invalid('BAD_SYNC', `options has no setting ${Object.keys(rest).join(', ')}`);
    if (!needsShop && shopId !== undefined) throw invalid('BAD_SYNC', 'options.shopId is for a Google Sheets stock or product sync');
    const given = spreadsheet ?? spreadsheetId;
    const id = typeof given === 'string' ? spreadsheetIdOf(given) : null;
    if (!id) throw invalid('BAD_SYNC', `options.spreadsheet is the spreadsheet's address (https://docs.google.com/spreadsheets/d/…) or its id; ${shape}`);
    const tab = sheet === undefined || sheet === null ? GOOGLE_SHEETS_DEFAULT_TAB[entity] : typeof sheet === 'string' ? sheet.trim() : '';
    const control = [...tab].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127);
    if (!tab || tab.length > 100 || control) throw invalid('BAD_SYNC', 'options.sheet is the name of a tab, at most 100 characters');
    const out: GoogleSheetsSyncOptions = { spreadsheetId: id, sheet: tab };
    if (needsShop) {
      const shop = typeof shopId === 'string' && UUID.test(shopId) ? await this.prisma.shop.findFirst({ where: { id: shopId, companyId }, select: { id: true } }) : null;
      if (!shop) throw invalid('BAD_SYNC', `options.shopId must be one of this company's shops; ${shape}`);
      out.shopId = shop.id;
    }
    const others = await this.prisma.integrationSync.findMany({ where: { connectionId, ...(selfId ? { id: { not: selfId } } : {}) }, select: { name: true, options: true } });
    const clash = others.find((o) => {
      const opts = (o.options ?? {}) as Partial<GoogleSheetsSyncOptions>;
      return opts.spreadsheetId === id && opts.sheet?.toLowerCase() === tab.toLowerCase();
    });
    if (clash) throw invalid('BAD_SYNC', `Sync ${clash.name} already keeps the tab "${tab}" of this spreadsheet: choose another tab`);
    return out;
  }

  /** A settlement sync's bank account: one of the company's, active, standing for the Razorpay balance. */
  private async clearingAccount(companyId: string, options: unknown): Promise<SettlementSyncOptions> {
    const shape = "A settlement sync needs options { bankAccountId }: the company's bank account that stands for the Razorpay balance (its clearing account)";
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw invalid('BAD_SYNC', shape);
    const { bankAccountId, ...rest } = options as Record<string, unknown>;
    if (Object.keys(rest).length) throw invalid('BAD_SYNC', `options has no setting ${Object.keys(rest).join(', ')}`);
    const account = typeof bankAccountId === 'string' && UUID.test(bankAccountId) ? await this.prisma.companyBankAccount.findFirst({ where: { id: bankAccountId, companyId }, select: { id: true, isActive: true } }) : null;
    if (!account) throw invalid('BAD_SYNC', `options.bankAccountId must be one of this company's bank accounts; ${shape}`);
    if (!account.isActive) throw invalid('BAD_SYNC', 'options.bankAccountId names an inactive bank account');
    return { bankAccountId: account.id };
  }

  /** A sync's shop (one of the company's): where an order sync's sales orders are made, or whose stock a WooCommerce stock sync sends. */
  private async shopOption(companyId: string, options: unknown, shape: string): Promise<ShopSyncOptions> {
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw invalid('BAD_SYNC', shape);
    const { shopId, ...rest } = options as Record<string, unknown>;
    if (Object.keys(rest).length) throw invalid('BAD_SYNC', `options has no setting ${Object.keys(rest).join(', ')}`);
    const shop = typeof shopId === 'string' && UUID.test(shopId) ? await this.prisma.shop.findFirst({ where: { id: shopId, companyId }, select: { id: true } }) : null;
    if (!shop) throw invalid('BAD_SYNC', `options.shopId must be one of this company's shops; ${shape}`);
    return { shopId: shop.id };
  }

  /** A stock sync's shop (one of the company's) and Shopify location. */
  private async stockOptions(companyId: string, options: unknown): Promise<StockSyncOptions> {
    const shape = 'A stock sync needs options { shopId, locationId }: the shop whose stock it sends, and the Shopify location (GET /integrations/connections/:name/locations)';
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw invalid('BAD_SYNC', shape);
    const { shopId, locationId, ...rest } = options as Record<string, unknown>;
    if (Object.keys(rest).length) throw invalid('BAD_SYNC', `options has no setting ${Object.keys(rest).join(', ')}`);
    if (typeof locationId !== 'string' || !SHOPIFY_LOCATION_ID.test(locationId)) throw invalid('BAD_SYNC', `options.locationId must be a Shopify location, gid://shopify/Location/…; ${shape}`);
    const shop = typeof shopId === 'string' && UUID.test(shopId) ? await this.prisma.shop.findFirst({ where: { id: shopId, companyId }, select: { id: true } }) : null;
    if (!shop) throw invalid('BAD_SYNC', `options.shopId must be one of this company's shops; ${shape}`);
    return { shopId: shop.id, locationId };
  }

  async list() {
    const companyId = requireTenantCompanyId();
    const rows = await this.prisma.integrationSync.findMany({ where: { companyId }, orderBy: { name: 'asc' }, include: { connection: { select: { name: true } } } });
    return rows.map((r) => this.view(r));
  }

  async create(user: RequestUser, name: string, input: SyncInput) {
    const companyId = requireTenantCompanyId();
    if (!SECRET_NAME.test(name)) throw new BadRequestException('Sync names start with a letter and use letters, digits, ".", "_" or "-" (at most 64)');
    if (typeof input.connection !== 'string' || input.intervalMinutes === undefined) throw invalid('BAD_SYNC', 'connection and intervalMinutes are required');
    if (input.startFrom !== undefined && input.startFrom !== 'now' && input.startFrom !== 'all') throw invalid('BAD_SYNC', 'startFrom must be "now" or "all"');
    const { entity, connection, options } = await this.validate(companyId, { ...input, connection: input.connection, intervalMinutes: input.intervalMinutes });
    assertMayDefine(user, connection.kind, entity);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await assertIntegrationLimit(tx, 'syncs', companyId, syncLimit(), () => tx.integrationSync.count({ where: { companyId } }));
        return tx.integrationSync.create({
          data: {
            companyId,
            connectionId: connection.id,
            name,
            entity,
            path: input.path ?? null,
            body: input.body ? (input.body as Prisma.InputJsonValue) : Prisma.DbNull,
            options: options ? (options as Prisma.InputJsonValue) : Prisma.DbNull,
            intervalMinutes: input.intervalMinutes!,
            enabled: input.enabled ?? true,
            // From now: only changes made after the sync exists, unless asked for every record.
            cursorAt: input.startFrom === 'all' ? null : new Date(),
            createdById: user.id,
            updatedById: user.id,
          },
          include: { connection: { select: { name: true } } },
        });
      });
      await this.audit.logTenant(user, { action: AuditAction.SYNC_CREATED, entityType: 'IntegrationSync', entityId: row.id, newValues: this.auditView(row) });
      return this.view(row);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException(`A sync named ${name} already exists`);
      throw err;
    }
  }

  async update(user: RequestUser, name: string, input: SyncInput) {
    const before = await this.find(name);
    const entityAfter = input.entity ?? before.entity;
    // Options name the connection's own things (a Zoho tax map, a Razorpay clearing account): they stay
    // with the same entity on the same connection. A stock or order sync's shop stays whatever changes.
    const keepsOptions = entityAfter === before.entity && (input.connection === undefined || input.connection === before.connection.name);
    const definitionChanged = ['connection', 'entity', 'path', 'body', 'options'].some((k) => input[k as keyof SyncInput] !== undefined);
    // Checked as it will be stored: changed fields, else the current ones.
    const { entity, connection, options } = await this.validate(
      before.companyId,
      {
        ...input,
      connection: input.connection ?? before.connection.name,
      intervalMinutes: input.intervalMinutes ?? before.intervalMinutes,
      entity: entityAfter,
      path: input.path !== undefined ? input.path : before.path,
      body: input.body !== undefined ? input.body : (before.body as Record<string, unknown> | null),
        options:
          input.options !== undefined
            ? input.options
            : entityAfter === 'stock' || entityAfter === 'order' || keepsOptions
              ? (before.options as Record<string, unknown> | null)
              : null,
      },
      before.id,
      definitionChanged,
    );
    // Switching a sync on or off, or its interval, changes nothing it does; anything else is defined anew.
    if (definitionChanged) assertMayDefine(user, connection.kind, entity);
    const row = await this.prisma.integrationSync.update({
      where: { id: before.id },
      data: {
        connectionId: connection.id,
        entity,
        options: options ? (options as Prisma.InputJsonValue) : Prisma.DbNull,
        ...(input.path !== undefined ? { path: input.path } : {}),
        ...(input.body !== undefined ? { body: input.body ? (input.body as Prisma.InputJsonValue) : Prisma.DbNull } : {}),
        ...(input.intervalMinutes !== undefined ? { intervalMinutes: input.intervalMinutes } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(definitionChanged ? { version: { increment: 1 } } : {}),
        updatedById: user.id,
      },
      include: { connection: { select: { name: true } } },
    });
    await this.audit.logTenant(user, { action: AuditAction.SYNC_UPDATED, entityType: 'IntegrationSync', entityId: row.id, oldValues: this.auditView(before), newValues: this.auditView(row) });
    return this.view(row);
  }

  async remove(user: RequestUser, name: string) {
    const row = await this.find(name);
    await this.prisma.integrationSync.delete({ where: { id: row.id } });
    await this.audit.logTenant(user, { action: AuditAction.SYNC_DELETED, entityType: 'IntegrationSync', entityId: row.id, newValues: { name } });
  }

  /** Moves where the next run starts: every record ("all"), changes from now, or changes after a given time. */
  async reset(user: RequestUser, name: string, input: SyncResetInput) {
    const before = await this.find(name);
    const from = input.from ?? 'now';
    let cursorAt: Date | null;
    if (from === 'all') cursorAt = null;
    else if (from === 'now') cursorAt = new Date();
    else {
      cursorAt = new Date(from);
      if (Number.isNaN(cursorAt.getTime())) throw invalid('BAD_SYNC', 'from must be "all", "now" or an ISO date and time');
    }
    const row = await this.prisma.integrationSync.update({
      where: { id: before.id },
      data: { cursorAt, cursorId: null, updatedById: user.id },
      include: { connection: { select: { name: true } } },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.SYNC_UPDATED,
      entityType: 'IntegrationSync',
      entityId: row.id,
      oldValues: { cursorAt: before.cursorAt },
      newValues: { cursorAt: row.cursorAt, change: 'reset' },
    });
    return this.view(row);
  }

  /** Makes the sync due now: the dispatcher queues its changes on its next tick (within a minute). */
  async runNow(user: RequestUser, name: string) {
    const before = await this.find(name);
    if (!before.enabled) throw new ConflictException({ code: 'SYNC_DISABLED', message: 'Enable the sync before running it' });
    const row = await this.prisma.integrationSync.update({ where: { id: before.id }, data: { nextRunAt: new Date(), updatedById: user.id }, include: { connection: { select: { name: true } } } });
    return this.view(row);
  }

  private auditView(row: IntegrationSync & { connection: { name: string } }) {
    return {
      name: row.name,
      connection: row.connection.name,
      entity: row.entity,
      path: row.path,
      options: row.options,
      intervalMinutes: row.intervalMinutes,
      enabled: row.enabled,
      version: row.version,
      hasBody: row.body !== null,
    };
  }
}
