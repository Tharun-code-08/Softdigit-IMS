import { ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate, type ValidationError } from 'class-validator';
import { Prisma } from '@prisma/client';
import { holdsPermission } from '@/common/auth/permission-catalog';
import type { ConfigResolverService } from '@/common/config/config-resolver.service';
import { resolveCustomFieldWrite } from '@/common/config/custom-field-values';
import { applyWritePolicy, fieldPolicy, type FieldPolicy } from '@/common/config/module-fields';
import type { CustomFieldSnapshot } from '@/common/config/custom-fields';
import {
  a1Sheet,
  columnLetters,
  GoogleSheetsError,
  growTab,
  MAX_SHEET_ROWS,
  readValues,
  spreadsheetTabs,
  tabNamed,
  writeValues,
  type GoogleSheetsAccess,
  type GoogleSheetsCall,
  type SheetCell,
} from '@/common/integrations/google-sheets/google-sheets-api';
import {
  IMPORT_STATUS_COLUMN,
  missingToCreate,
  productLayout,
  productRows,
  type ProductLayout,
  type ProductValues,
} from '@/common/integrations/google-sheets/google-sheets-products';
import { SHEETS_LEASE_MS, SHEETS_PRODUCTS_ACTION, sheetDate, sheetsSync, withSheetsLease, type SheetsSync } from '@/common/integrations/google-sheets/google-sheets-syncs';
import type { RequestUser } from '@/common/types/request-user';
import { sheetsAccount, sheetsCall, sheetsFailure, sheetsFinal, type SheetsActionDeps } from '@/common/workflow-engine/connectors/google-sheets-actions';
import type { Contract } from '@/common/workflow-engine/plugins/contract';
import type { ActionContext, ActionResult, WorkflowAction } from '@/common/workflow-engine/plugins/action-registry';
import { CreateProductDto } from '../../products/dto/create-product.dto';
import { UpdateProductDto } from '../../products/dto/update-product.dto';
import type { ProductsService } from '../../products/products.service';
import { refusalMessage, syncActingUser } from '../order-import';

/** Products one run asks the products service to create or change (made or refused); the rest wait for the next run. */
export const PRODUCT_CHANGES_PER_RUN = 200;
/** A run stops asking well before another job may take its lease over; the next run carries on. */
export const PRODUCT_RUN_BUDGET_MS = SHEETS_LEASE_MS / 2;

export type ProductsImportDeps = SheetsActionDeps & {
  readonly products: Pick<ProductsService, 'create' | 'update'>;
  readonly config: Pick<ConfigResolverService, 'resolve'>;
};

type Existing = {
  id: string;
  productCode: string;
  description: string;
  category: string;
  uom: string;
  hsnCode: string | null;
  gstRate: Prisma.Decimal;
  purchasePrice: Prisma.Decimal;
  sellingPrice: Prisma.Decimal;
  brand: string | null;
  isActive: boolean;
  customFields: Prisma.JsonValue | null;
};
type Rules = { readonly policy: FieldPolicy; readonly fields: CustomFieldSnapshot[] };
type Tally = { created: number; updated: number; unchanged: number; failed: number; asked: number; more: boolean };
/** A row's outcome: `asked` when the products service was called; `forbidden` when it refused the user outright (403). */
type Outcome = { error?: string; asked: boolean; forbidden?: boolean };

/** What a status cell says of a row that was imported and has not changed since. */
const SETTLED = /^(created|updated|in sync)\b/i;
const MAX_STATUS = 300;

/** The validation messages of a DTO, one line. */
const messagesOf = (errors: ValidationError[]): string[] =>
  errors.flatMap((e) => [...Object.values(e.constraints ?? {}), ...messagesOf(e.children ?? [])]);

/**
 * Products in from a Google Sheets tab (#195). Each run reads the whole tab and makes each row's
 * product match it: a new SKU becomes a product stocked in the sync's shop, an existing one takes the
 * cells that are filled in and differ. Row by row, the outcome goes in the "Import status" column.
 *
 * - Products are made and changed as the user who created the sync, through the products service,
 *   with that user's shops and the company's SKU limit, and audited as theirs. The company's product
 *   field rules apply as in the app: mandatory and hidden fields, and required custom fields.
 * - Nothing is guessed: a row with a bad value, a missing field or a SKU given twice is reported in
 *   its status cell and left alone; the other rows go ahead.
 * - Stock is never changed: opening stock and stock counts are not the sheet's to set. An empty cell
 *   leaves the product's value as it is, so a sheet with a few columns changes only those.
 * - Unchanged rows cost nothing; a status cell is written only when its text changes.
 * - Bounded: a run asks the products service about at most PRODUCT_CHANGES_PER_RUN rows, made or refused,
 *   and stops asking after PRODUCT_RUN_BUDGET_MS. Once the service refuses a new product outright (the
 *   plan's SKU limit, the subscription, the shop), the run asks about no more new ones: each is marked
 *   with that reason. The next run comes at once only when this one got somewhere.
 */
export class SheetsProductsImportAction implements WorkflowAction {
  readonly type = SHEETS_PRODUCTS_ACTION;
  readonly executable = true;
  readonly contract: Contract = {
    version: 1,
    strict: true,
    description: "Create and update the company's products from the rows of a Google Sheets tab (a product sync, #195).",
    params: { connection: { type: 'string', description: 'Name of a Google Sheets connection', required: true } },
  };

  constructor(
    private readonly deps: ProductsImportDeps,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult> {
    const account = await sheetsAccount(this.deps.connections, params?.connection);
    if ('failed' in account) return account.failed;
    const sync = await sheetsSync(this.deps.prisma, ctx.companyId, ctx.syncId);
    if (!sync?.shopId) return sheetsFinal('no Google Sheets product sync to run');
    const shop = await this.deps.prisma.shop.findFirst({ where: { id: sync.shopId, companyId: ctx.companyId }, select: { id: true } });
    if (!shop) return sheetsFinal(`shop ${sync.shopId} is not one of this company's`);
    const user = await syncActingUser(this.deps.prisma, ctx.companyId, sync.createdById);
    if (!user) return sheetsFinal("the user who created the sync can no longer act for the company: create the sync again as an active user");
    if (!holdsPermission(user.permissions ?? [], 'product:write')) return sheetsFinal('the user who created the sync may not change products (product:write)');

    try {
      const config = await this.deps.config.resolve({ shopId: shop.id });
      if (!config.modules.products.enabled) return sheetsFinal('the Products module is turned off for this company');
      const rules: Rules = { policy: fieldPolicy('products', config), fields: config.customFields.products ?? [] };
      const tally = await withSheetsLease(this.deps.prisma, ctx.companyId, sync, () => this.run(account.access, sync, user, rules, sheetsCall(this.deps, this.type, ctx)), this.now);
      // At once only when this run got somewhere: refusals alone wait for the sync's interval.
      if (tally.more && tally.created + tally.updated > 0) await this.deps.prisma.integrationSync.update({ where: { id: sync.id }, data: { nextRunAt: this.now() } });
      const parts = [`created ${tally.created}`, `updated ${tally.updated}`, `${tally.unchanged} unchanged`];
      if (tally.failed) parts.push(`${tally.failed} row(s) refused (see the ${IMPORT_STATUS_COLUMN} column)`);
      if (tally.more) parts.push('more on the next run');
      return { performed: true, detail: `google sheets: "${sync.sheet}": ${parts.join(', ')}` };
    } catch (err) {
      return sheetsFailure(err);
    }
  }

  private async run(access: GoogleSheetsAccess, sync: SheetsSync, user: RequestUser, rules: Rules, call: GoogleSheetsCall): Promise<Tally> {
    const { tabs } = await spreadsheetTabs(access, sync.spreadsheetId, call);
    const tab = tabNamed(tabs, sync.sheet);
    if (!tab) throw new GoogleSheetsError(`the spreadsheet has no tab named "${sync.sheet}"`, false);
    const values = await readValues(access, sync.spreadsheetId, a1Sheet(tab.title), call);
    const tally: Tally = { created: 0, updated: 0, unchanged: 0, failed: 0, asked: 0, more: false };
    if (values.length <= 1) return tally;
    if (values.length > MAX_SHEET_ROWS) throw new GoogleSheetsError(`the tab "${sync.sheet}" has more than ${MAX_SHEET_ROWS} rows: split it`, false);
    const layout = productLayout(values[0]);
    if ('problem' in layout) throw new GoogleSheetsError(`the tab "${sync.sheet}": ${layout.problem}`, false);

    const rows = productRows(values, layout);
    const skus = rows.flatMap((r) => ('sku' in r && r.sku && !r.error ? [r.sku] : []));
    const existing = new Map<string, Existing>();
    for (let i = 0; i < skus.length; i += 1000) {
      const found = await this.deps.prisma.product.findMany({
        where: { companyId: user.companyId!, productCode: { in: skus.slice(i, i + 1000) } },
        select: { id: true, productCode: true, description: true, category: true, uom: true, hsnCode: true, gstRate: true, purchasePrice: true, sellingPrice: true, brand: true, isActive: true, customFields: true },
      });
      for (const p of found) existing.set(p.productCode, p);
    }

    const statuses = new Map<number, string>();
    const started = this.now().getTime();
    const today = sheetDate(this.now());
    let noNew: string | null = null;
    for (const row of rows) {
      if ('blank' in row) continue;
      const current = String(values[row.row - 1]?.[layout.status.index] ?? '').trim();
      if (row.error) {
        tally.failed += 1;
        statuses.set(row.row, `Error: ${row.error}`);
        continue;
      }
      const product = existing.get(row.sku);
      const changes = product ? changedValues(product, row.values) : null;
      if (product && !Object.keys(changes!).length) {
        tally.unchanged += 1;
        if (!SETTLED.test(current)) statuses.set(row.row, 'In sync');
        continue;
      }
      if (!product && noNew) {
        tally.failed += 1;
        statuses.set(row.row, `Error: ${noNew}`);
        continue;
      }
      if (tally.asked >= PRODUCT_CHANGES_PER_RUN || this.now().getTime() - started >= PRODUCT_RUN_BUDGET_MS) {
        tally.more = true;
        continue;
      }
      const outcome = product ? await this.update(user, rules, product, changes!) : await this.create(user, rules, sync.shopId!, row.sku, row.values);
      if (outcome.asked) tally.asked += 1;
      // Refused outright (the plan's SKU limit, the subscription, the shop): every other new product would be too.
      if (!product && outcome.forbidden) noNew = outcome.error ?? 'refused';
      if (outcome.error) {
        tally.failed += 1;
        statuses.set(row.row, `Error: ${outcome.error}`);
      } else {
        tally[product ? 'updated' : 'created'] += 1;
        statuses.set(row.row, `${product ? 'Updated' : 'Created'} ${today}`);
      }
    }
    await this.writeStatuses(access, sync, tab, layout, values, statuses, call);
    return tally;
  }

  /** A new product, stocked in the sync's shop with no opening stock. */
  private async create(user: RequestUser, rules: Rules, shopId: string, sku: string, values: ProductValues): Promise<Outcome> {
    const missing = missingToCreate(values);
    if (missing.length) return { error: `a new product needs ${missing.join(', ')}`, asked: false };
    // No opening stock: stock is never the sheet's to set.
    const body: Record<string, unknown> = { productCode: sku, ...values, plants: [{ shopId, openingStock: 0 }] };
    const refused = this.applyRules(user, rules, body, null, 'create');
    if (refused) return { error: refused, asked: false };
    const dto = plainToInstance(CreateProductDto, body);
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    if (errors.length) return { error: messagesOf(errors).join('; '), asked: false };
    try {
      await this.deps.products.create(user, dto);
      return { asked: true };
    } catch (err) {
      return { error: refusalMessage(err), asked: true, forbidden: err instanceof ForbiddenException };
    }
  }

  /** The cells that differ, written to the product. */
  private async update(user: RequestUser, rules: Rules, product: Existing, changes: ProductValues): Promise<Outcome> {
    const body: Record<string, unknown> = { ...changes };
    const refused = this.applyRules(user, rules, body, product.customFields, 'update');
    if (refused) return { error: refused, asked: false };
    if (!Object.keys(body).length) return { asked: false };
    const dto = plainToInstance(UpdateProductDto, body);
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    if (errors.length) return { error: messagesOf(errors).join('; '), asked: false };
    try {
      await this.deps.products.update(user, product.id, dto);
      return { asked: true };
    } catch (err) {
      return { error: refusalMessage(err), asked: true };
    }
  }

  /**
   * The company's product field rules, as the app applies them to a create or update: hidden fields
   * dropped, mandatory ones required, and custom fields' defaults and required ones applied.
   */
  private applyRules(user: RequestUser, rules: Rules, body: Record<string, unknown>, stored: Prisma.JsonValue | null, mode: 'create' | 'update'): string | null {
    const issues = applyWritePolicy('products', rules.policy, body, mode);
    if (issues.length) return issues.map((i) => i.message).join('; ');
    const custom = resolveCustomFieldWrite({ fields: rules.fields, role: user.role, submitted: undefined, stored, mode });
    if (custom.issues.length) return custom.issues.map((i) => i.message).join('; ');
    if (custom.values) body.customFields = custom.values;
    return null;
  }

  /** Each row's outcome, in its status cell: only those whose text changes, in one write. */
  private async writeStatuses(
    access: GoogleSheetsAccess,
    sync: SheetsSync,
    tab: Awaited<ReturnType<typeof spreadsheetTabs>>['tabs'][number],
    layout: ProductLayout,
    values: readonly (readonly SheetCell[])[],
    statuses: ReadonlyMap<number, string>,
    call: GoogleSheetsCall,
  ): Promise<void> {
    const column = columnLetters(layout.status.index + 1);
    const cell = (row: number) => `${a1Sheet(tab.title)}!${column}${row}`;
    const data: { range: string; values: SheetCell[][] }[] = [];
    if (layout.status.added) data.push({ range: cell(1), values: [[IMPORT_STATUS_COLUMN]] });
    for (const [row, status] of statuses) {
      const text = status.length > MAX_STATUS ? `${status.slice(0, MAX_STATUS - 1)}…` : status;
      if (String(values[row - 1]?.[layout.status.index] ?? '').trim() !== text) data.push({ range: cell(row), values: [[text]] });
    }
    if (!data.length) return;
    await growTab(access, sync.spreadsheetId, tab, { rows: 1, columns: layout.status.index + 1 }, call);
    await writeValues(access, sync.spreadsheetId, data, call);
  }
}

/** The values a row gives that differ from the product's. */
export function changedValues(product: Existing, values: ProductValues): ProductValues {
  const out: ProductValues = {};
  for (const field of ['description', 'category', 'uom', 'hsnCode', 'brand'] as const) {
    if (values[field] !== undefined && values[field] !== (product[field] ?? undefined)) out[field] = values[field];
  }
  for (const field of ['gstRate', 'purchasePrice', 'sellingPrice'] as const) {
    if (values[field] !== undefined && !new Prisma.Decimal(values[field]!).equals(product[field])) out[field] = values[field];
  }
  if (values.isActive !== undefined && values.isActive !== product.isActive) out.isActive = values.isActive;
  return out;
}
