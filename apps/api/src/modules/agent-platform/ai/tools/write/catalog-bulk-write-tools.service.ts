import { Injectable, OnModuleInit } from '@nestjs/common';
import type { RequestUser } from '@/common/types/request-user';
import { ProductsService } from '@/modules/products/products.service';
import { CreateProductDto } from '@/modules/products/dto/create-product.dto';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { AgentTaskService } from '../../../tasks/agent-task.service';
import { TaskExecutorService } from '../../../tasks/task-executor.service';
import { validateAsDto } from '../../../tasks/validate-payload';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';

const ARCHIVE_PRODUCT = 'catalog.archive_product';
const IMPORT_PRODUCTS = 'catalog.import_products';
export const MAX_IMPORT_ROWS = 200;
/** Rows listed in an import draft's summary; the rest are counted. */
const SUMMARY_ROWS = 10;

type ProductRow = {
  id: string;
  productCode?: string;
  description?: string;
  category?: string;
  sellingPrice?: unknown;
  purchasePrice?: unknown;
};

type ArchivePayload = { productId: string; productLabel: string; action: 'delete' | 'archive' };

type ImportRowPayload = {
  productCode: string;
  description: string;
  category: string;
  uom: string;
  purchasePrice: number;
  sellingPrice: number;
  gstRate?: number;
  hsnCode?: string;
  brand?: string;
  mrp?: number;
  plants: Array<{ shopId: string; openingStock: number }>;
};

type ImportPayload = { rows: ImportRowPayload[] };

type ImportResult = { created: string[]; alreadyThere: string[]; failed: Array<{ code: string; error: string }> };

function money(value: unknown): string {
  const num = Number(value ?? 0);
  return `₹${Number.isFinite(num) ? num.toLocaleString('en-IN') : String(value)}`;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
}

function optionalNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : NaN;
}

/** The same prefix ProductsService uses for generated codes: three letters of the category. */
export function skuPrefix(category: string): string {
  const letters = category.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return (letters.slice(0, 3) || 'PRD').padEnd(3, 'X');
}

/**
 * Catalog write tools for removing a product and adding many at once (e.g. from a
 * spreadsheet the user sent the assistant). Both draft an AgentTask; approval runs
 * through ProductsService like the REST API (shop scope, unique codes, archive with
 * stock write-off, audit).
 * Idempotency: removing an already-archived or deleted product is treated as done;
 * an import row whose code exists with the same name counts as created by an earlier
 * attempt, so a retried step never duplicates products.
 */
@Injectable()
export class CatalogBulkWriteToolsService implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly executor: TaskExecutorService,
    private readonly tasks: AgentTaskService,
    private readonly products: ProductsService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'archive_product',
      id: ARCHIVE_PRODUCT,
      description:
        'Draft removing (deleting) a product for the user to approve, for "remove/delete item X". A product that ' +
        'was never used is deleted; one with stock or history is archived instead (stock left is written off) and ' +
        'its past documents stay. Nothing changes until the user approves. Identify the product with product_id ' +
        '(preferred) or an exact product_query. Relay the returned summary verbatim.',
      inputSchema: {
        type: 'object',
        properties: {
          product_id: { type: 'string' },
          product_query: { type: 'string', description: 'Product name or code, used when product_id is unknown' },
        },
      },
      requiredPermission: 'product:write',
      featureFlag: 'stock',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draftArchive(ctx, input),
    });

    this.registry.register({
      name: 'import_products',
      id: IMPORT_PRODUCTS,
      description:
        `Draft adding several new products at once (up to ${MAX_IMPORT_ROWS}), e.g. from a spreadsheet the user ` +
        'sent. Each row: name, category, purchase_price and selling_price in ₹ are required; product_code, ' +
        'gst_rate, hsn_code, uom, brand and mrp are optional (a missing code is generated from the category). ' +
        'Rows that are invalid or whose code already exists are reported, not drafted. Products start with zero ' +
        'stock. Nothing is created until the user approves. Relay the returned summary verbatim and mention any ' +
        'rows that were left out.',
      inputSchema: {
        type: 'object',
        properties: {
          shop_id: { type: 'string', description: "Store to assign the products to (defaults to the user's shop)" },
          rows: {
            type: 'array',
            maxItems: MAX_IMPORT_ROWS,
            items: {
              type: 'object',
              properties: {
                product_code: { type: 'string' },
                name: { type: 'string' },
                category: { type: 'string' },
                purchase_price: { type: 'number', minimum: 0 },
                selling_price: { type: 'number', minimum: 0 },
                gst_rate: { type: 'number', minimum: 0, maximum: 40 },
                hsn_code: { type: 'string' },
                uom: { type: 'string' },
                brand: { type: 'string' },
                mrp: { type: 'number', minimum: 0 },
              },
              required: ['name', 'category', 'purchase_price', 'selling_price'],
            },
          },
        },
        required: ['rows'],
      },
      requiredPermission: 'product:write',
      featureFlag: 'stock',
      version: 1,
      confirmationRequired: true,
      costLevel: 'medium',
      auditRequired: true,
      handler: (ctx, input) => this.draftImport(ctx, input),
    });

    this.executor.registerRunner({
      name: ARCHIVE_PRODUCT,
      run: async (user, payload) => {
        const data = payload as ArchivePayload;
        try {
          const outcome = (await this.products.remove(user, data.productId)) as { archived?: boolean };
          return { ...data, archived: Boolean(outcome?.archived) };
        } catch (err) {
          // Retry safety: an earlier attempt already archived or deleted it.
          const message = err instanceof Error ? err.message : String(err);
          if (/already been deleted|archived/i.test(message)) return { ...data, archived: true };
          if (await this.isGone(user, data.productId)) return { ...data, archived: false };
          throw err;
        }
      },
      verify: (result) => {
        if (!(result as ArchivePayload)?.productId) throw new Error('Product removal returned an unexpected result shape');
      },
      describe: (result) => {
        const data = result as ArchivePayload & { archived: boolean };
        return data.archived
          ? `✅ *${data.productLabel}* was archived: it no longer shows in product lists or new documents, and its history is kept.`
          : `✅ *${data.productLabel}* was deleted.`;
      },
    });

    this.executor.registerRunner({
      name: IMPORT_PRODUCTS,
      run: async (user, payload) => {
        const data = payload as ImportPayload;
        const result: ImportResult = { created: [], alreadyThere: [], failed: [] };
        for (const row of data.rows) {
          try {
            const validated = await validateAsDto(CreateProductDto, row);
            await this.products.create(user, validated);
            result.created.push(row.productCode);
          } catch (err) {
            // Retry safety: the same code with the same name means an earlier attempt made it.
            const existing = await this.findByCode(user, row.productCode);
            if (existing && existing.description?.toLowerCase() === row.description.toLowerCase()) {
              result.created.push(row.productCode);
            } else if (existing) {
              result.alreadyThere.push(row.productCode);
            } else {
              result.failed.push({ code: row.productCode, error: err instanceof Error ? err.message : String(err) });
            }
          }
        }
        return result;
      },
      verify: (result) => {
        const data = result as ImportResult;
        if (!Array.isArray(data?.created)) throw new Error('Product import returned an unexpected result shape');
        if (data.created.length === 0 && data.failed.length > 0) {
          throw new Error(`No products were created: ${data.failed[0].error}`);
        }
      },
      describe: (result) => {
        const data = result as ImportResult;
        const lines = [`✅ ${data.created.length} product(s) created. They start with zero stock; add stock with a goods receipt.`];
        if (data.alreadyThere.length) lines.push(`⚠️ Skipped ${data.alreadyThere.length} whose code is already used by another product: ${data.alreadyThere.slice(0, 10).join(', ')}`);
        if (data.failed.length) {
          lines.push(`❌ ${data.failed.length} could not be created:`);
          for (const failure of data.failed.slice(0, 10)) lines.push(`- ${failure.code}: ${failure.error}`);
        }
        return lines.join('\n');
      },
    });
  }

  private async draftArchive(ctx: AgentToolContext, input: Record<string, unknown>): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) {
      throw new Error('Product removal drafting is only available in a chat conversation');
    }
    const product = await this.resolveProduct(ctx.user, input);
    if ('clarify' in product) return product;

    const impact = (await this.products.deletionImpact(ctx.user, product.id)) as {
      action?: 'delete' | 'archive';
      archived?: boolean;
      reason?: string;
      currentStock?: number;
    };
    if (impact.archived) {
      return { clarify: `${this.label(product)} has already been removed (archived). Tell the user nothing more is needed.` };
    }
    const action: 'delete' | 'archive' = impact.action === 'delete' ? 'delete' : 'archive';
    const payload: ArchivePayload = { productId: product.id, productLabel: this.label(product), action };

    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      type: ARCHIVE_PRODUCT,
      payload,
      summary: [
        `🗑️ *Remove product draft*`,
        `Product: ${payload.productLabel}`,
        action === 'delete'
          ? 'It has never been used, so it will be deleted for good.'
          : `It has stock or history, so it will be archived instead of deleted.${
              (impact.currentStock ?? 0) > 0 ? ` The ${impact.currentStock} left in stock will be written off.` : ''
            } Its past documents stay.`,
        '',
        'Approve to remove it, cancel to keep it.',
      ].join('\n'),
      steps: [ARCHIVE_PRODUCT],
    });

    return {
      task_number: task.taskNumber,
      status: task.status,
      summary: task.summary,
      note: 'Draft created. The user must approve to remove the product, or cancel to keep it.',
    };
  }

  private async draftImport(ctx: AgentToolContext, input: Record<string, unknown>): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) {
      throw new Error('Product import drafting is only available in a chat conversation');
    }
    const rawRows = Array.isArray(input.rows) ? (input.rows as Array<Record<string, unknown>>) : [];
    if (rawRows.length === 0) throw new Error('rows must list at least one product');
    if (rawRows.length > MAX_IMPORT_ROWS) {
      throw new Error(`Draft at most ${MAX_IMPORT_ROWS} products at a time; split the rest into another draft`);
    }
    const shopId = this.resolveShopId(ctx.user, input.shop_id);

    const invalid: Array<{ row: number; error: string }> = [];
    const existingCodes: string[] = [];
    const reserved = new Set<string>();
    const nextByPrefix = new Map<string, number>();
    const rows: ImportRowPayload[] = [];

    for (const [index, raw] of rawRows.entries()) {
      const rowNumber = index + 1;
      const name = text(raw?.name ?? raw?.description);
      const category = text(raw?.category);
      const purchasePrice = Number(raw?.purchase_price);
      const sellingPrice = Number(raw?.selling_price);
      const gstRate = optionalNumber(raw?.gst_rate);
      const mrp = optionalNumber(raw?.mrp);
      const problems: string[] = [];
      if (name.length < 2) problems.push('name is missing');
      if (!category) problems.push('category is missing');
      if (!Number.isFinite(purchasePrice) || purchasePrice < 0) problems.push('purchase_price must be a number ≥ 0');
      if (!Number.isFinite(sellingPrice) || sellingPrice < 0) problems.push('selling_price must be a number ≥ 0');
      if (Number.isNaN(gstRate)) problems.push('gst_rate must be a number');
      if (Number.isNaN(mrp)) problems.push('mrp must be a number');
      if (problems.length) {
        invalid.push({ row: rowNumber, error: problems.join('; ') });
        continue;
      }

      let code = text(raw?.product_code).toUpperCase();
      if (code) {
        if (reserved.has(code)) {
          invalid.push({ row: rowNumber, error: `product_code ${code} appears twice in this list` });
          continue;
        }
        if (await this.findByCode(ctx.user, code)) {
          existingCodes.push(code);
          continue;
        }
      } else {
        code = await this.generateCode(ctx.user, category, reserved, nextByPrefix);
      }

      const row: ImportRowPayload = {
        productCode: code,
        description: name,
        category,
        uom: text(raw?.uom) || 'NOS',
        purchasePrice,
        sellingPrice,
        ...(gstRate !== undefined ? { gstRate } : {}),
        ...(text(raw?.hsn_code) ? { hsnCode: text(raw?.hsn_code) } : {}),
        ...(text(raw?.brand) ? { brand: text(raw?.brand) } : {}),
        ...(mrp !== undefined ? { mrp } : {}),
        plants: [{ shopId, openingStock: 0 }],
      };
      try {
        await validateAsDto(CreateProductDto, row);
      } catch (err) {
        invalid.push({ row: rowNumber, error: (err instanceof Error ? err.message : String(err)).replace(/^Invalid draft: /, '') });
        continue;
      }
      reserved.add(code);
      rows.push(row);
    }

    if (rows.length === 0) {
      return {
        clarify: 'None of the rows can be added. Tell the user which rows have problems and which codes already exist.',
        invalid_rows: invalid,
        existing_codes: existingCodes,
      };
    }

    const listed = rows.slice(0, SUMMARY_ROWS).map(
      (row) => `- ${row.productCode}: ${row.description} (${row.category}) — buy ${money(row.purchasePrice)} / sell ${money(row.sellingPrice)}`,
    );
    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      type: IMPORT_PRODUCTS,
      payload: { rows } satisfies ImportPayload,
      summary: [
        `📦 *Add ${rows.length} product(s) draft*`,
        ...listed,
        ...(rows.length > SUMMARY_ROWS ? [`… and ${rows.length - SUMMARY_ROWS} more`] : []),
        ...(existingCodes.length ? [`Left out (code already exists): ${existingCodes.slice(0, 10).join(', ')}${existingCodes.length > 10 ? '…' : ''}`] : []),
        ...(invalid.length ? [`Left out (problems): rows ${invalid.slice(0, 10).map((i) => i.row).join(', ')}${invalid.length > 10 ? '…' : ''}`] : []),
        'They start with zero stock; add stock with a goods receipt.',
        '',
        'Approve to create them, cancel to discard, or tell me what to change.',
      ].join('\n'),
      steps: [IMPORT_PRODUCTS],
    });

    return {
      task_number: task.taskNumber,
      status: task.status,
      summary: task.summary,
      drafted: rows.length,
      invalid_rows: invalid,
      existing_codes: existingCodes,
      note: 'Draft created. The user must approve to create the products, cancel to discard, or describe changes. Mention the rows that were left out.',
    };
  }

  /** The next free code for this category's prefix (e.g. ELE012), skipping codes already taken or reserved. */
  private async generateCode(
    user: RequestUser,
    category: string,
    reserved: Set<string>,
    nextByPrefix: Map<string, number>,
  ): Promise<string> {
    const prefix = skuPrefix(category);
    let next = nextByPrefix.get(prefix);
    if (next === undefined) {
      next = 1;
      try {
        const found = await this.products.list(user, { search: prefix, limit: 500 });
        for (const row of found.data as unknown as ProductRow[]) {
          const code = row.productCode?.toUpperCase() ?? '';
          const suffix = code.startsWith(prefix) ? code.slice(prefix.length) : '';
          if (/^\d{1,15}$/.test(suffix)) next = Math.max(next, Number(suffix) + 1);
        }
      } catch {
        // Fall through with 1: the create step still refuses a duplicate code.
      }
    }
    let code = `${prefix}${String(next).padStart(3, '0')}`;
    while (reserved.has(code)) {
      next += 1;
      code = `${prefix}${String(next).padStart(3, '0')}`;
    }
    nextByPrefix.set(prefix, next + 1);
    return code;
  }

  private async findByCode(user: RequestUser, code: string): Promise<ProductRow | null> {
    try {
      const found = await this.products.list(user, { search: code, limit: 5 });
      const rows = found.data as unknown as ProductRow[];
      return rows.find((row) => row.productCode?.toLowerCase() === code.toLowerCase()) ?? null;
    } catch {
      return null;
    }
  }

  private async isGone(user: RequestUser, productId: string): Promise<boolean> {
    try {
      await this.products.get(user, productId);
      return false;
    } catch {
      return true;
    }
  }

  private async resolveProduct(
    user: RequestUser,
    input: Record<string, unknown>,
  ): Promise<ProductRow | { clarify: string; candidates?: unknown[] }> {
    if (typeof input.product_id === 'string' && input.product_id.trim()) {
      const product = (await this.products.get(user, input.product_id.trim())) as unknown as ProductRow;
      if (!product?.id) throw new Error('Product could not be resolved');
      return product;
    }
    const query = String(input.product_query ?? '').trim();
    if (!query) throw new Error('product_id or product_query is required');
    const found = await this.products.list(user, { search: query, limit: 5 });
    const candidates = found.data as unknown as ProductRow[];
    if (candidates.length === 0) {
      return { clarify: `No product matches "${query}". Ask the user for the exact product name or code.` };
    }
    const exact = candidates.filter(
      (c) => c.productCode?.toLowerCase() === query.toLowerCase() || c.description?.toLowerCase() === query.toLowerCase(),
    );
    if (candidates.length > 1 && exact.length !== 1) {
      return {
        clarify: `Multiple products match "${query}". Ask the user which one they mean.`,
        candidates: candidates.map((c) => ({ id: c.id, productCode: c.productCode, description: c.description })),
      };
    }
    return exact[0] ?? candidates[0];
  }

  private label(product: ProductRow): string {
    return `${product.description ?? 'product'}${product.productCode ? ` (${product.productCode})` : ''}`;
  }

  private resolveShopId(user: RequestUser, requested: unknown): string {
    const shopId = (typeof requested === 'string' && requested.trim()) || user.shopId || accessibleShopIds(user)[0];
    if (!shopId) throw new Error('No warehouse/shop is accessible for this account');
    return shopId;
  }
}
