import { ConflictException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import type { RequestUser } from '@/common/types/request-user';
import { ProductsService } from '@/modules/products/products.service';
import { PrismaService } from '@/prisma/prisma.service';
import type { ProductAsk } from '../../../choices/draft-choices';
import { DraftEditError } from '../../../reading/reading-draft';
import { AgentTaskService } from '../../../tasks/agent-task.service';
import { TaskExecutorService } from '../../../tasks/task-executor.service';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';
import { CreateProductDto } from '@/modules/products/dto/create-product.dto';
import { UpdateProductDto } from '@/modules/products/dto/update-product.dto';
import { validateAsDto } from '../../../tasks/validate-payload';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { ToolRefusal } from '../tool-refusal';
import { ProductFinderService, isNotFound, type NotFound } from '../product-finder.service';
import { saidNumber } from '../said-values';

const CREATE_PRODUCT = 'catalog.create_product';
const UPDATE_PRODUCT = 'catalog.update_product';
const REMOVE_PRODUCT = 'catalog.remove_product';

type ProductRow = {
  id: string;
  productCode?: string;
  description?: string;
  uom?: string;
  category?: string;
  purchasePrice?: unknown;
  sellingPrice?: unknown;
  gstRate?: unknown;
  brand?: string | null;
  hsnCode?: string | null;
  plants?: Array<{ shopId: string; storageLocationId?: string | null; openingStock?: unknown }>;
  isActive?: boolean;
};

type CreateProductPayload = {
  productCode?: string;
  description: string;
  category: string;
  uom: string;
  purchasePrice: number;
  /** Null while the person has not said it: the draft cannot be approved until they do. */
  sellingPrice: number | null;
  gstRate?: number;
  brand?: string;
  hsnCode?: string;
  plants: Array<{ shopId: string; storageLocationId?: string; openingStock: number }>;
  /** These are only on a draft still being filled in by tapping (WhatsApp chat). None is saved on the product. */
  version?: number;
  asks?: ProductAsk[];
  buyGiven?: boolean;
  warehouseLabel?: string;
  locationLabel?: string;
};

type Location = { id: string; code: string; name: string | null };

const locationName = (l: Location) => l.name?.trim() || l.code;

const locationAsk = (locations: Location[]): ProductAsk => ({
  field: 'location',
  question: 'Which storage location?',
  options: locations.map((l) => ({ id: l.id, label: locationName(l) })),
  chosen: null,
});

const stillMissing = (payload: CreateProductPayload): string[] => [
  ...(payload.asks ?? []).filter((a) => !a.chosen).map((a) => (a.field === 'warehouse' ? 'The warehouse is not chosen.' : 'The storage location is not chosen.')),
  ...(payload.sellingPrice === null ? ['The selling price is missing.'] : []),
];

type UpdateProductPayload = {
  productId: string;
  productLabel: string;
  changes: Record<string, unknown>;
};

function money(value: unknown): string {
  const num = Number(value ?? 0);
  return `₹${Number.isFinite(num) ? num.toLocaleString('en-IN') : String(value)}`;
}

function productSummary(p: CreateProductPayload, buyGiven: boolean, warehouse: string | null, location: string | null): string {
  const openingStock = p.plants[0]?.openingStock ?? 0;
  return [
    `🆕 *New product draft*`,
    `Code: ${p.productCode || 'given when you approve'}`,
    `Name: ${p.description}`,
    `Category: ${p.category} | UoM: ${p.uom}`,
    p.sellingPrice === null
      ? 'Selling price: (not given)'
      : `Buy: ${money(p.purchasePrice)}${buyGiven ? '' : ' (same as selling: tell me if it’s different)'} | Sell: ${money(p.sellingPrice)}`,
    ...(p.gstRate !== undefined ? [`GST: ${p.gstRate}%`] : []),
    ...(p.brand ? [`Brand: ${p.brand}`] : []),
    ...(p.hsnCode ? [`HSN: ${p.hsnCode}`] : []),
    ...(warehouse ? [`Warehouse: ${warehouse}`] : []),
    ...(location ? [`Storage location: ${location}`] : []),
    openingStock > 0 ? `Opening stock: ${openingStock.toLocaleString('en-IN')} ${p.uom}` : `Starts with zero stock — add stock later with Receive goods.`,
    '',
    stillMissing(p).length ? 'A few details are still needed.' : 'Reply *approve* to create this product, *cancel* to discard, or tell me what to change.',
  ].join('\n');
}

/** delete: never used, so it goes for good. deactivate: it has stock or history, so it is hidden instead (as the Products page does). */
type RemoveProductPayload = { productId: string; productLabel: string; action: 'delete' | 'deactivate' };

type RemoveProductResult = { productId: string; productLabel: string; outcome: 'deleted' | 'deactivated' };

const UPDATABLE_FIELDS: Record<string, string> = {
  selling_price: 'sellingPrice',
  purchase_price: 'purchasePrice',
  description: 'description',
  category: 'category',
  gst_rate: 'gstRate',
  hsn_code: 'hsnCode',
  brand: 'brand',
  is_active: 'isActive',
};

/**
 * Phase 3 write tools for the product catalog. Each tool drafts an AgentTask;
 * the user's "approve" executes through ProductsService with the same guards
 * as the REST API (shop scope, unique product code, AuditLog).
 * Idempotency: create retries resolve the existing product by its unique
 * code; update is naturally idempotent (same values re-applied).
 */
@Injectable()
export class CatalogWriteToolsService implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly executor: TaskExecutorService,
    private readonly tasks: AgentTaskService,
    private readonly products: ProductsService,
    private readonly prisma: PrismaService,
    private readonly finder: ProductFinderService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'create_product',
      id: CREATE_PRODUCT,
      description:
        'Draft a new catalog product for the user to approve. This does NOT create it — the user must reply ' +
        '"approve" first. The product name is needed, and the selling price: on WhatsApp draft without it (and without a warehouse ' +
        'or location) and the person is offered them; in the web app ask for the price first. Never ask for a product code (the ' +
        "next code of the company's series is given on approval unless the user gives one), and do not ask for " +
        'category or purchase price: pass them when the user says them or they are obvious from the name. The ' +
        'product starts with zero stock unless the user says how many are in the shop (opening_stock); goods bought later come in with a goods receipt. The app shows the draft itself: tell the person in one line that it is ready, and do not repeat it.',
      inputSchema: {
        type: 'object',
        properties: {
          product_code: { type: 'string', description: 'Only when the user gives one; otherwise the next code is given on approval' },
          description: { type: 'string', description: 'Product name/description, in the language and script the person wrote it (a Tamil name stays in Tamil)' },
          category: { type: 'string', description: 'Product category, e.g. Electrical (default General)' },
          uom: { type: 'string', description: 'Unit of measure (defaults to NOS)' },
          purchase_price: { type: 'number', minimum: 0, description: 'Buy price in ₹ (default: the selling price)' },
          selling_price: { type: 'number', minimum: 0, description: 'Sell price in ₹' },
          gst_rate: { type: 'number', minimum: 0, maximum: 28, description: 'GST % (optional)' },
          brand: { type: 'string' },
          hsn_code: { type: 'string' },
          shop_id: { type: 'string', description: "Warehouse to assign the product to, as the user names it (defaults to the user's shop)" },
          storage_location: { type: 'string', description: 'Storage location in that warehouse, as the user names it' },
          opening_stock: { type: 'number', minimum: 0, description: 'How many are in the shop now, only when the user says so ("50 pieces in stock")' },
          same_name_ok: { type: 'boolean', description: 'Only after the user said they want a second product with a name that is already there' },
        },
        required: ['description'],
      },
      requiredPermission: 'product:write',
      featureFlag: 'stock',
      requiredModule: 'products',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draftCreateProduct(ctx, input),
    });

    this.registry.register({
      name: 'update_product',
      id: UPDATE_PRODUCT,
      description:
        'Draft a product update (price change, rename, category, GST rate, activate/deactivate) for the user to ' +
        'approve. Use for "change selling price of X to 899", "rename product Y", "deactivate Z". This does NOT ' +
        'apply the change — the user must reply "approve" first. Identify the product with product_query (the name or code as the person wrote it: the app finds the product, so never look it up first), or product_id when you already have it. The app shows the draft itself: tell the person in one line that it is ready, and do not repeat it.',
      inputSchema: {
        type: 'object',
        properties: {
          product_id: { type: 'string' },
          product_query: { type: 'string', description: 'Product name or code, used when product_id is unknown' },
          selling_price: { type: 'number', minimum: 0, description: 'New sell price in ₹' },
          purchase_price: { type: 'number', minimum: 0, description: 'New buy price in ₹' },
          description: { type: 'string', description: 'New product name/description' },
          category: { type: 'string' },
          gst_rate: { type: 'number', minimum: 0, maximum: 28 },
          brand: { type: 'string' },
          hsn_code: { type: 'string', description: 'HSN code (4 to 8 digits)' },
          is_active: { type: 'boolean', description: 'false to deactivate, true to reactivate' },
        },
      },
      requiredPermission: 'product:write',
      featureFlag: 'stock',
      requiredModule: 'products',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      // Only switching a product off asks for the fingerprint; other changes are a plain tap.
      phoneConfirm: (payload) => (payload as UpdateProductPayload).changes?.isActive === false,
      handler: (ctx, input) => this.draftUpdateProduct(ctx, input),
    });

    this.executor.registerRunner({
      name: CREATE_PRODUCT,
      blockers: (payload) => stillMissing(payload as CreateProductPayload),
      run: async (user, payload) => {
        const dto = payload as CreateProductPayload;
        // A draft without a code gets the next one of the company's series now, not when drafted (a cancelled draft
        // would leave a gap in the series).
        const generateCode = !dto.productCode;
        const validated = await validateAsDto(CreateProductDto, generateCode ? { ...dto, productCode: 'AUTO' } : dto);
        if (generateCode) return this.products.create(user, validated, { generateCode: true });
        try {
          return await this.products.create(user, validated);
        } catch (err) {
          // Retry safety: the unique product code means a duplicate create can
          // only mean the earlier attempt succeeded — return that product.
          const existing = await this.findByCode(user, dto.productCode ?? '');
          if (existing) {
            if (!this.matchesProduct(existing, validated)) {
              throw new ConflictException('The existing product code does not match the approved product');
            }
            return existing;
          }
          throw err;
        }
      },
      verify: (result) => {
        const product = result as ProductRow;
        if (!product?.id) throw new Error('Product creation returned an unexpected result shape');
      },
      describe: (result) => {
        const product = result as ProductRow;
        return `✅ Product *${product.description}* (${product.productCode}) created with selling price ${money(product.sellingPrice)}. Add stock with Receive goods when it arrives.`;
      },
    });

    this.executor.registerRunner({
      name: UPDATE_PRODUCT,
      run: async (user, payload) => {
        const data = payload as UpdateProductPayload;
        return this.products.update(user, data.productId, await validateAsDto(UpdateProductDto, data.changes));
      },
      verify: (result) => {
        const product = result as ProductRow;
        if (!product?.id) throw new Error('Product update returned an unexpected result shape');
      },
      describe: (result) => {
        const product = result as ProductRow;
        return `✅ Product *${product.description}* (${product.productCode}) updated. Current prices: buy ${money(product.purchasePrice)} / sell ${money(product.sellingPrice)}.`;
      },
    });

    this.registry.register({
      name: 'remove_product',
      id: REMOVE_PRODUCT,
      description:
        'Draft removing a product for the user to approve, for "remove/delete item X". A product that was never ' +
        'used (no stock, no documents) is deleted for good; one with stock or history is deactivated instead: it ' +
        'leaves product lists and new documents, and its stock and past documents stay. Nothing changes until the ' +
        'user approves. Identify the product with product_query (the name or code as the person wrote it: the app finds the product, so never look it up first), or product_id when you already have it. To also clear ' +
        'its stock, draft write_off_stock separately. The app shows the draft itself: tell the person in one line that it is ready, and do not repeat it.',
      inputSchema: {
        type: 'object',
        properties: {
          product_id: { type: 'string' },
          product_query: { type: 'string', description: 'Product name or code, used when product_id is unknown' },
        },
      },
      requiredPermission: 'product:write',
      featureFlag: 'stock',
      requiredModule: 'products',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      phoneConfirm: true,
      handler: (ctx, input) => this.draftRemoveProduct(ctx, input),
    });

    this.executor.registerRunner({
      name: REMOVE_PRODUCT,
      run: async (user, payload): Promise<RemoveProductResult> => {
        const data = payload as RemoveProductPayload;
        const { productId, productLabel } = data;
        if (data.action === 'delete') {
          try {
            await this.products.remove(user, productId);
            return { productId, productLabel, outcome: 'deleted' };
          } catch (err) {
            // Retry safety: an earlier attempt already deleted it.
            if (await this.isGone(user, productId)) return { productId, productLabel, outcome: 'deleted' };
            // It was used after the draft was made: hide it instead, the safer form of what was approved.
            if (!this.isDeleteBlocked(err)) throw err;
          }
        }
        // Deactivating twice is harmless, so a retried step needs no special case.
        await this.products.update(user, productId, await validateAsDto(UpdateProductDto, { isActive: false }));
        return { productId, productLabel, outcome: 'deactivated' };
      },
      verify: (result) => {
        if (!(result as RemoveProductResult)?.productId) throw new Error('Product removal returned an unexpected result shape');
      },
      describe: (result) => {
        const data = result as RemoveProductResult;
        return data.outcome === 'deleted'
          ? `✅ *${data.productLabel}* was deleted.`
          : `✅ *${data.productLabel}* was deactivated: it no longer shows in product lists or new documents. Its stock and past documents are kept.`;
      },
    });
  }

  /**
   * Drafts a new product for approval. The assistant's `create_product` tool calls it, and so does the WhatsApp form's answer,
   * which also gives `storage_location_id` and `opening_stock` (checked against the database before it gets here) and
   * `warehouse_label` / `storage_location_label` (shown in the summary only).
   */
  async draftCreateProduct(ctx: AgentToolContext, input: Record<string, unknown>): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) {
      throw new Error('Product drafting is only available in a chat conversation');
    }
    const productCode = String(input.product_code ?? '').trim().toUpperCase();
    const description = String(input.description ?? '').trim();
    const category = String(input.category ?? '').trim() || 'General';
    if (!description) throw new ToolRefusal('description (the product name) is required');
    // An empty value is not a price of zero: the person is asked for it.
    const sellingGiven = input.selling_price !== undefined && input.selling_price !== null && input.selling_price !== '';
    const sellingPrice = sellingGiven ? (saidNumber(input.selling_price) ?? Number.NaN) : Number.NaN;
    // On WhatsApp a missing detail is asked for under the draft, to tap or type; elsewhere the model asks first.
    const fillable = Boolean(ctx.linkId) && typeof input.warehouse_label !== 'string';
    const noPrice = !sellingGiven && fillable;
    if (!noPrice && (!Number.isFinite(sellingPrice) || sellingPrice < 0)) throw new ToolRefusal('selling_price must be ≥ 0. Ask the user for the selling price.');
    const buyGiven = input.purchase_price !== undefined && input.purchase_price !== null && input.purchase_price !== '';
    const purchasePrice = buyGiven ? (saidNumber(input.purchase_price) ?? Number.NaN) : noPrice ? 0 : sellingPrice;
    if (!Number.isFinite(purchasePrice) || purchasePrice < 0) throw new ToolRefusal('purchase_price must be ≥ 0');

    const existing = productCode ? await this.findByCode(ctx.user, productCode) : null;
    if (existing) {
      return {
        clarify: `Product code ${productCode} already exists (${existing.description}). Ask the user for a different code, or whether they meant to update the existing product.`,
      };
    }

    // The same name again is nearly always the product they have: asked about, so the list does not fill up with doubles.
    if (input.same_name_ok !== true) {
      const same = (await this.finder.open(ctx.user, { retiredToo: true })).sameName(description);
      if (same) {
        return {
          clarify: `${same.description} (${same.productCode}) is already in the product list${same.isActive === false ? ', switched off' : ''}. Tell the person and ask what they want: ${same.isActive === false ? 'switch it on again (update_product with is_active true)' : 'change that product (update_product)'}, or a second product with the same name (create_product with same_name_ok true).`,
        };
      }
    }

    // The WhatsApp form already checked its warehouse and location; what the model gives is looked up here.
    const fromForm = typeof input.warehouse_label === 'string';
    const place = fromForm ? null : await this.resolvePlace(ctx.user, input, fillable);
    if (place && 'clarify' in place) return place;
    const shopId = place ? place.shopId : this.resolveShopId(ctx.user, input.shop_id);
    const warehouseLabel = place ? place.warehouse : input.warehouse_label;
    const locationLabel = place ? place.storageLabel : input.storage_location_label;
    const openingGiven = input.opening_stock !== undefined && input.opening_stock !== null && input.opening_stock !== '';
    const openingStock = openingGiven ? (saidNumber(input.opening_stock) ?? Number.NaN) : 0;
    if (!Number.isFinite(openingStock) || openingStock < 0) throw new ToolRefusal('opening_stock must be ≥ 0');
    const storageLocationId = place ? place.storageLocationId : typeof input.storage_location_id === 'string' && input.storage_location_id.trim() ? input.storage_location_id.trim() : undefined;
    const label = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
    const payload: CreateProductPayload = {
      ...(productCode ? { productCode } : {}),
      description,
      category,
      uom: (typeof input.uom === 'string' && input.uom.trim()) || 'NOS',
      purchasePrice,
      sellingPrice: noPrice ? null : sellingPrice,
      ...(Number.isFinite(Number(input.gst_rate)) && input.gst_rate !== undefined
        ? { gstRate: Number(input.gst_rate) }
        : {}),
      ...(typeof input.brand === 'string' && input.brand.trim() ? { brand: input.brand.trim() } : {}),
      ...(typeof input.hsn_code === 'string' && input.hsn_code.trim() ? { hsnCode: input.hsn_code.trim() } : {}),
      plants: [{ shopId, ...(storageLocationId ? { storageLocationId } : {}), openingStock }],
    };
    const asks = place?.asks ?? [];
    // The checks approval will run, run now (with a stand-in for a price still to come): a draft that could only fail is never offered.
    await validateAsDto(CreateProductDto, { ...payload, productCode: productCode || 'AUTO', sellingPrice: payload.sellingPrice ?? 0 });
    const warehouse = label(warehouseLabel);
    const location = label(locationLabel);
    if (asks.length || noPrice) Object.assign(payload, { version: 1, asks, buyGiven, ...(warehouse ? { warehouseLabel: warehouse } : {}), ...(location ? { locationLabel: location } : {}) });

    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      originTurnId: ctx.turnId,
      type: CREATE_PRODUCT,
      payload,
      summary: productSummary(payload, buyGiven, warehouse, location),
      steps: [CREATE_PRODUCT],
    });

    return {
      task_number: task.taskNumber,
      status: task.status,
      summary: task.summary,
      note: stillMissing(payload).length
        ? 'Draft created, but details are missing: the person is offered them to tap or type under your reply. Do not ask them to approve yet.'
        : 'Draft created. The user must reply "approve" to create the product, "cancel" to discard, or describe changes.',
    };
  }

  /** One detail tapped or typed for a product draft still being filled in: the warehouse, its location, or the price. */
  async fillProductDraft(user: RequestUser, task: { id: string; payload: unknown }, field: string, value: string | number): Promise<void> {
    const payload = JSON.parse(JSON.stringify(task.payload)) as CreateProductPayload;
    const version = payload.version ?? 1;
    const plant = payload.plants[0]!;
    if (field === 'price') {
      const price = Number(value);
      if (!Number.isFinite(price) || price < 0) throw new DraftEditError('The price must be a number.');
      payload.sellingPrice = price;
      if (!payload.buyGiven) payload.purchasePrice = price;
    } else {
      const ask = payload.asks?.find((a) => a.field === field);
      const option = ask?.options.find((o) => o.id === String(value));
      if (!ask || !option || (field === 'warehouse' && !accessibleShopIds(user).includes(option.id))) throw new DraftEditError('That choice is not on this draft.');
      ask.chosen = option;
      if (ask.field === 'location') {
        plant.storageLocationId = option.id;
        payload.locationLabel = option.label;
      } else {
        plant.shopId = option.id;
        delete plant.storageLocationId;
        delete payload.locationLabel;
        payload.warehouseLabel = option.label;
        // The locations asked about are those of the warehouse now chosen.
        const locations = await this.locationsOf(option.id);
        payload.asks = [ask, ...(locations.length > 1 ? [locationAsk(locations)] : [])];
        if (locations.length === 1) {
          plant.storageLocationId = locations[0]!.id;
          payload.locationLabel = locationName(locations[0]!);
        }
      }
    }
    payload.version = version + 1;
    const summary = productSummary(payload, Boolean(payload.buyGiven), payload.warehouseLabel ?? null, payload.locationLabel ?? null);
    if (!(await this.tasks.updateDraft(task.id, version, payload as unknown as Record<string, unknown>, summary))) throw new ConflictException('The draft changed in the meantime.');
  }

  /** Drafts a product update for approval. The assistant's `update_product` tool calls it, and so does the WhatsApp edit form's answer. */
  async draftUpdateProduct(ctx: AgentToolContext, input: Record<string, unknown>): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) {
      throw new Error('Product drafting is only available in a chat conversation');
    }

    const product = await this.resolveProduct(ctx.user, input);
    if ('clarify' in product) return product;

    const changes: Record<string, unknown> = {};
    const described: string[] = [];
    for (const [inputKey, dtoKey] of Object.entries(UPDATABLE_FIELDS)) {
      const value = input[inputKey];
      if (value === undefined || value === null) continue;
      if (inputKey === 'is_active') {
        changes[dtoKey] = Boolean(value);
        // The phone app reads the line "Deactivate the product" (apps/mobile/src/lib/assistant.ts): change it there too.
        described.push(`${value ? 'Activate' : 'Deactivate'} the product`);
      } else if (inputKey === 'selling_price' || inputKey === 'purchase_price' || inputKey === 'gst_rate') {
        const num = saidNumber(value) ?? Number.NaN;
        if (!Number.isFinite(num) || num < 0) throw new ToolRefusal(`${inputKey} must be a number ≥ 0`);
        changes[dtoKey] = num;
        const current = inputKey === 'selling_price' ? product.sellingPrice : inputKey === 'purchase_price' ? product.purchasePrice : product.gstRate;
        described.push(
          inputKey === 'gst_rate'
            ? `GST: ${Number(current ?? 0)}% → ${num}%`
            : `${inputKey === 'selling_price' ? 'Sell' : 'Buy'} price: ${money(current)} → ${money(num)}`,
        );
      } else {
        const text = String(value).trim();
        if (!text) continue;
        changes[dtoKey] = text;
        described.push(`${dtoKey}: "${String((product as Record<string, unknown>)[dtoKey] ?? '—')}" → "${text}"`);
      }
    }
    if (Object.keys(changes).length === 0) {
      throw new ToolRefusal('No changes given — provide at least one field to update (e.g. selling_price)');
    }

    const label = `${product.description ?? 'product'}${product.productCode ? ` (${product.productCode})` : ''}`;
    const payload: UpdateProductPayload = { productId: product.id, productLabel: label, changes };

    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      originTurnId: ctx.turnId,
      type: UPDATE_PRODUCT,
      payload,
      summary: [
        `✏️ *Product update draft*`,
        `Product: ${label}`,
        ...described.map((line) => `- ${line}`),
        '',
        'Reply *approve* to apply this change, *cancel* to discard, or tell me what to change.',
      ].join('\n'),
      steps: [UPDATE_PRODUCT],
    });

    return {
      task_number: task.taskNumber,
      status: task.status,
      summary: task.summary,
      note: 'Draft created. The user must reply "approve" to apply the update, "cancel" to discard, or describe changes.',
    };
  }

  private async draftRemoveProduct(ctx: AgentToolContext, input: Record<string, unknown>): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) {
      throw new Error('Product removal drafting is only available in a chat conversation');
    }
    const product = await this.resolveProduct(ctx.user, input);
    if ('clarify' in product) return product;

    const label = `${product.description ?? 'product'}${product.productCode ? ` (${product.productCode})` : ''}`;
    const impact = (await this.products.deletionImpact(ctx.user, product.id)) as {
      canDelete?: boolean;
      currentStock?: number;
    };
    const action: RemoveProductPayload['action'] = impact.canDelete ? 'delete' : 'deactivate';
    if (action === 'deactivate' && product.isActive === false) {
      return { clarify: `${label} is already deactivated. Tell the user nothing more is needed.` };
    }
    const stock = Number(impact.currentStock ?? 0);
    const payload: RemoveProductPayload = { productId: product.id, productLabel: label, action };

    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      originTurnId: ctx.turnId,
      type: REMOVE_PRODUCT,
      payload,
      summary: [
        `🗑️ *Remove product draft*`,
        `Product: ${label}`,
        action === 'delete'
          ? 'It has never been used, so it will be deleted for good.'
          : `It has stock or history, so it will be deactivated instead of deleted: it leaves product lists and new documents, and its past documents stay.${
              stock > 0 ? ` The ${stock} in stock stay on the books; write them off separately if they are gone.` : ''
            }`,
        '',
        'Reply *approve* to remove it, *cancel* to keep it.',
      ].join('\n'),
      steps: [REMOVE_PRODUCT],
    });

    return {
      task_number: task.taskNumber,
      status: task.status,
      summary: task.summary,
      note: 'Draft created. The user must reply "approve" to remove the product, or "cancel" to keep it.',
    };
  }

  private async isGone(user: RequestUser, productId: string): Promise<boolean> {
    try {
      await this.products.get(user, productId);
      return false;
    } catch (err) {
      if (err instanceof NotFoundException) return true;
      throw err;
    }
  }

  private matchesProduct(existing: ProductRow, approved: CreateProductDto): boolean {
    if (existing.productCode?.toLowerCase() !== approved.productCode?.toLowerCase()) return false;
    const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
    for (const field of ['description', 'category', 'brand', 'hsnCode'] as const) {
      if (approved[field] === undefined || existing[field] === undefined) continue;
      if (text(existing[field]) !== text(approved[field])) return false;
    }
    if (existing.uom !== undefined && existing.uom.toLowerCase() !== approved.uom.toLowerCase()) return false;
    for (const field of ['purchasePrice', 'sellingPrice', 'gstRate'] as const) {
      if (approved[field] === undefined || existing[field] === undefined) continue;
      if (existing[field] === null || Number(existing[field]) !== approved[field]) return false;
    }
    if (existing.plants) {
      if (existing.plants.length !== approved.plants.length) return false;
      for (const plant of approved.plants) {
        const stored = existing.plants.find((row) =>
          row.shopId === plant.shopId && (row.storageLocationId ?? null) === (plant.storageLocationId ?? null));
        if (!stored || Number(stored.openingStock ?? 0) !== Number(plant.openingStock ?? 0)) return false;
      }
    }
    return true;
  }

  /** ProductsService.remove refuses a product with stock or history with PRODUCT_DELETE_BLOCKED. */
  private isDeleteBlocked(err: unknown): boolean {
    const response = (err as { getResponse?: () => unknown })?.getResponse?.() as { error?: { code?: string } } | undefined;
    return response?.error?.code === 'PRODUCT_DELETE_BLOCKED';
  }

  private async findByCode(user: RequestUser, code: string): Promise<ProductRow | null> {
    try {
      // The search also finds names, brands and barcodes with these letters: enough rows that the code itself is among them.
      const found = await this.products.list(user, { search: code, limit: 50 });
      const rows = found.data as unknown as ProductRow[];
      return rows.find((row) => row.productCode?.toLowerCase() === code.toLowerCase()) ?? null;
    } catch {
      return null;
    }
  }

  /** The product to change or remove, switched-off ones too, read whole: the draft shows what each value is now. */
  private async resolveProduct(user: RequestUser, input: Record<string, unknown>): Promise<ProductRow | NotFound> {
    const found = (await this.finder.open(user, { retiredToo: true })).find(input);
    if (isNotFound(found)) return found;
    return (await this.products.get(user, found.id)) as unknown as ProductRow;
  }

  /**
   * The warehouse and storage location of a product drafted in chat. A model passes names, numbers or nothing, so both are
   * looked up among the person's own. What cannot be told is asked: under the draft when it can be tapped there (`fillable`),
   * else by the model.
   */
  private async resolvePlace(
    user: RequestUser,
    input: Record<string, unknown>,
    fillable: boolean,
  ): Promise<{ shopId: string; warehouse?: string; storageLocationId?: string; storageLabel?: string; asks: ProductAsk[] } | { clarify: string }> {
    const said = (value: unknown) => (typeof value === 'string' ? value.trim().toLowerCase() : '');
    const shops = await this.prisma.shop.findMany({
      where: { id: { in: accessibleShopIds(user) }, isActive: true },
      select: { id: true, shopName: true, shopNumber: true },
      orderBy: { shopName: 'asc' },
    });
    if (!shops.length) throw new ToolRefusal('No warehouse/shop is accessible for this account');
    const wanted = said(input.shop_id);
    const home = shops.find((s) => s.id === user.shopId);
    // With no home warehouse and several to choose from, none is picked for them when they can tap one.
    const shop = wanted ? shops.find((s) => [s.id, s.shopName, s.shopNumber].some((v) => said(v) === wanted)) : (home ?? (shops.length === 1 || !fillable ? shops[0] : undefined));
    if (!shop) {
      if (!fillable) return { clarify: `There is no warehouse "${String(input.shop_id)}". Ask the user which one: ${shops.map((s) => s.shopName).join(', ')}.` };
      const ask: ProductAsk = { field: 'warehouse', question: 'Which warehouse?', options: shops.map((s) => ({ id: s.id, label: s.shopName })), chosen: null };
      return { shopId: shops[0]!.id, asks: [ask] };
    }
    const locations = await this.locationsOf(shop.id);
    const place = { shopId: shop.id, warehouse: shop.shopName, asks: [] as ProductAsk[] };
    const asked = said(input.storage_location) || said(input.storage_location_id);
    const found = asked ? locations.find((l) => [l.id, l.code, l.name].some((v) => said(v) === asked)) : locations.length === 1 ? locations[0] : undefined;
    if (found) return { ...place, storageLocationId: found.id, storageLabel: locationName(found) };
    if (!locations.length) return place;
    if (!fillable) return { clarify: `Ask the user which storage location in ${shop.shopName} to use: ${locations.map(locationName).join(', ')}.` };
    return { ...place, asks: [locationAsk(locations)] };
  }

  private locationsOf(shopId: string): Promise<Location[]> {
    return this.prisma.storageLocation.findMany({ where: { shopId, isActive: true }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } });
  }

  private resolveShopId(user: RequestUser, requested: unknown): string {
    const shopId = (typeof requested === 'string' && requested.trim()) || user.shopId || accessibleShopIds(user)[0];
    if (!shopId) throw new ToolRefusal('No warehouse/shop is accessible for this account');
    return shopId;
  }
}
