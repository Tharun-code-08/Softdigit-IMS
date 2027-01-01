import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit, Optional } from '@nestjs/common';
import type { BulkProductUpsertDto } from '@/modules/products/dto/bulk-product-upsert.dto';
import type { AgentTask } from '@prisma/client';
import { paidMemberships } from '../../../common/auth/company-members';
import type { RequestUser } from '@/common/types/request-user';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { CustomersService } from '@/modules/customers/customers.service';
import { SalesOrdersService } from '@/modules/sales-orders/sales-orders.service';
import { SalesQuotationsService } from '@/modules/sales-quotations/sales-quotations.service';
import { resolveRolePermissions } from '@/common/auth/role-permissions';
import { ModuleAccessService } from '@/common/config/module-access.service';
import type { ModuleKey } from '@/common/config/module-registry';
import { StocktakeService } from '@/modules/stocktake/stocktake.service';
import { GoodsIssuesService } from '@/modules/goods-issues/goods-issues.service';
import { GoodsIssueReturnsService } from '@/modules/goods-issues/goods-issue-returns.service';
import { allocateReturn, isWrittenOff } from '@/modules/goods-issues/goods-issue-return-allocation';
import { toStockIssueLines } from '@/modules/units/unit-conversion';
import { GOODS_ISSUE_TYPES } from '../ai/tools/write/goods-issue-usage';
import { ProductsService } from '@/modules/products/products.service';
import { PurchaseOrdersService } from '@/modules/purchase-orders/purchase-orders.service';
import { companyPricesIncludeTax } from '@/common/gst/prices-include-tax';
import { poLineTaxPercent, poPaymentTerms, purchaseOrderDocument, purchaseOrderRemarks } from '@/common/pdf/po-document-defaults';
import { itemTaxFor, loadHsnRates } from '@/common/tax/item-tax';
import { SubscriptionService } from '@/modules/billing/subscription.service';
import { PrismaService } from '@/prisma/prisma.service';
import { ConfigService } from '@nestjs/config';
import { AgentTaskService, type AgentTaskWithSteps } from '../tasks/agent-task.service';
import { TaskExecutorService } from '../tasks/task-executor.service';
import { businessToday } from '../ai/tools/business-date';
import { ToolRegistry, type AgentToolContext } from '../ai/tools/tool-registry';
import {
  DraftEditError,
  activeLines,
  applyDraftEdits,
  buildReadingDraft,
  draftBlockers,
  draftSummary,
  draftView,
  isSale,
  isStockFigure,
  isCustomerDoc,
  isSupplierDoc,
  isBuying,
  ownProductsOnly,
  parseDraftEdits,
  type DraftAction,
  type DraftAsk,
  type DraftEdit,
  type DraftView,
  type ReadingDraft,
} from './reading-draft';
import { SuppliersService } from '@/modules/suppliers/suppliers.service';
import { NoteDocumentsService } from './note-documents.service';
import { ReadingStoreService } from './reading-store.service';
import { matchParty, normalizeName } from '@/common/matching/name-matching';
import { ToolRefusal } from '../ai/tools/tool-refusal';
import { stockUnitWord } from '@/modules/units/unit-words';
import { withRecordFields } from './record-fields';
import { UNIT_FACTS } from '@/modules/units/stock-unit';
import { settleUnits, settlesUnits, stockQuantity } from './draft-units';

const PO_TYPE = 'reading.po';
const PRODUCTS_TYPE = 'reading.add_products';
const STEP_PRODUCTS = 'reading.create_products';
const STEP_PO = 'reading.create_po';
const STEP_SUPPLIER = 'reading.create_supplier';
const EDIT_TYPE = 'reading.edit_draft';
const SO_TYPE = 'reading.so';
const QUOTE_TYPE = 'reading.quotation';
const STEP_CUSTOMER = 'reading.create_customer';
const STEP_SO = 'reading.create_so';
const STEP_QUOTE = 'reading.create_quotation';

const GR_TYPE = 'reading.gr';
const STEP_GR = 'reading.create_gr';

const COUNT_TYPE = 'reading.stocktake';
const STEP_COUNT = 'reading.create_stocktake';
const STEP_COUNT_SEND = 'reading.submit_stocktake';

/** The module each draft belongs to: a company that switched it off cannot draft it from chat either. */
const STOCK_TYPE = 'reading.opening_stock';
const PRICE_TYPE = 'reading.price_change';
const STEP_STOCK = 'reading.set_stock';
const STEP_PRICES = 'reading.set_prices';

/** The notes made as one record each: how they are drafted, run and reported. */
const NOTE_KINDS = [
  { action: 'customer_return', tool: 'draft_customer_return_from_reading', what: 'customer return (goods a customer sent back; saved as a draft return)', flag: 'sales', permission: 'shop:write', step: 'reading.create_customer_return', title: 'Customer return', number: 'returnNumber' },
  { action: 'delivery_note', tool: 'draft_delivery_note_from_reading', what: 'delivery note against a confirmed sales order of that customer (saved as a draft note)', flag: 'sales', permission: 'shop:write', step: 'reading.create_delivery_note', title: 'Delivery note', number: 'dnNumber' },
  { action: 'supplier_return', tool: 'draft_supplier_return_from_reading', what: 'supplier return against the goods receipt the items came in on (saved as a draft return)', flag: 'purchase', permission: 'shop:write', step: 'reading.create_supplier_return', title: 'Supplier return', number: 'returnNumber' },
  { action: 'supplier_bill', tool: 'draft_supplier_bill_from_reading', what: 'supplier bill against the posted goods receipt it matches (approving records the bill in the books, and first receives the goods into stock when they are not received yet)', flag: 'purchase', permission: ['shop:write', 'billing:write'], step: 'reading.create_supplier_bill', title: 'Supplier bill', number: 'billNumber' },
] as const;

const MODULE_OF: Record<DraftAction, ModuleKey> = { purchase_order: 'purchase-orders', goods_receipt: 'goods-receipts', add_products: 'products', sales_order: 'sales', quotation: 'sales-quotations', stocktake: 'warehouse', opening_stock: 'products', price_change: 'products', customer_return: 'returns', delivery_note: 'dispatch', supplier_return: 'returns', supplier_bill: 'supplier-bills', goods_issue: 'goods-issues', gi_return: 'goods-issues' };

const DRAFT_KINDS: Record<DraftAction, { type: string; steps: string[] }> = {
  purchase_order: { type: PO_TYPE, steps: [STEP_SUPPLIER, STEP_PRODUCTS, STEP_PO] },
  goods_receipt: { type: GR_TYPE, steps: [STEP_PRODUCTS, STEP_GR] },
  add_products: { type: PRODUCTS_TYPE, steps: [STEP_PRODUCTS] },
  sales_order: { type: SO_TYPE, steps: [STEP_CUSTOMER, STEP_PRODUCTS, STEP_SO] },
  quotation: { type: QUOTE_TYPE, steps: [STEP_CUSTOMER, STEP_PRODUCTS, STEP_QUOTE] },
  stocktake: { type: COUNT_TYPE, steps: [STEP_COUNT, STEP_COUNT_SEND] },
  opening_stock: { type: STOCK_TYPE, steps: [STEP_STOCK] },
  price_change: { type: PRICE_TYPE, steps: [STEP_PRICES] },
  customer_return: { type: 'reading.customer_return', steps: ['reading.create_customer_return'] },
  delivery_note: { type: 'reading.delivery_note', steps: ['reading.create_delivery_note'] },
  supplier_return: { type: 'reading.supplier_return', steps: ['reading.create_supplier_return'] },
  supplier_bill: { type: 'reading.supplier_bill', steps: ['reading.receive_goods', 'reading.post_receipt', 'reading.create_supplier_bill'] },
  goods_issue: { type: 'reading.goods_issue', steps: ['reading.create_goods_issue'] },
  gi_return: { type: 'reading.gi_return', steps: ['reading.create_gi_return'] },
};

type CreatedCount = { id: string; sessionNumber: string };

type CreatedCustomer = { customerId: string; name: string; created: boolean };

type CreatedSupplier = { supplierId: string | null; name: string; created: boolean };
type CreatedProducts = { created: Array<{ index: number; productId: string; productCode: string }> };

export function isReadingDraft(payload: unknown): payload is ReadingDraft {
  return Boolean(payload && typeof payload === 'object' && (payload as { reading?: unknown }).reading === true);
}

/**
 * Drafts made from a photo reading (a PO from an order note, new products from a list). The numbers are never retyped
 * by the chat model: the tools take the reading's number and build the draft in code from what was read and matched.
 * Approval is one or two ordered steps (add the new products, then the order that uses them); a person fixes or
 * changes lines in the review table or by telling the assistant (`edit_draft`), and approval is refused while
 * something is in doubt.
 */
/**
 * A supplier return's questions with the answers a live form already took: the goods receipt and why the goods go back. The
 * chat's own check (note-documents) keeps a choice that is still possible, so a receipt that no longer fits is asked again.
 */
function supplierReturnPresets(choices: { reason?: string; document?: string; documentLabel?: string }): DraftAsk[] {
  const reasons: Record<string, string> = { DAMAGED: 'Damaged', WRONG_ITEM: 'Wrong item', EXPIRED: 'Expired', EXCESS: 'Excess' };
  return [
    { field: 'document', label: 'Goods receipt', question: 'Which goods receipt did these come in on?', none: '', options: [], chosen: choices.document ? { id: choices.document, label: choices.documentLabel ?? choices.document } : null },
    { field: 'reason', label: 'Reason', question: 'Why are they going back?', none: '', options: [], chosen: choices.reason && reasons[choices.reason] ? { id: choices.reason, label: reasons[choices.reason]! } : null },
  ];
}

@Injectable()
export class ReadingDraftService implements OnModuleInit {
  private readonly logger = new Logger(ReadingDraftService.name);

  constructor(
    private readonly registry: ToolRegistry,
    private readonly executor: TaskExecutorService,
    private readonly tasks: AgentTaskService,
    private readonly store: ReadingStoreService,
    private readonly prisma: PrismaService,
    private readonly products: ProductsService,
    private readonly purchaseOrders: PurchaseOrdersService,
    private readonly subscriptions: SubscriptionService,
    private readonly customers: CustomersService,
    private readonly salesOrders: SalesOrdersService,
    private readonly quotations: SalesQuotationsService,
    private readonly stocktakes: StocktakeService,
    private readonly documents: NoteDocumentsService,
    private readonly modules: ModuleAccessService,
    private readonly suppliers: SuppliersService,
    @Optional() private readonly config?: ConfigService,
    @Optional() private readonly goodsIssues?: GoodsIssuesService,
    @Optional() private readonly goodsIssueReturns?: GoodsIssueReturnsService,
  ) {}

  /** Hours a list draft waits for approval before it is cancelled. */
  draftTtlHours(): number {
    const hours = Number(this.config?.get('AI_LIST_DRAFT_TTL_HOURS'));
    return Number.isFinite(hours) && hours > 0 ? hours : 48;
  }

  onModuleInit(): void {
    this.registry.register({
      name: 'draft_po_from_reading',
      id: PO_TYPE,
      description:
        'Draft a purchase order from a photo reading (the "Photo reading #N" in the conversation). Give the reading number: ' +
        'the lines, quantities and rates come from the reading itself, so never retype them. This does NOT create the PO; the ' +
        'person approves the draft first. supplier is only needed when the paper does not name one. Set add_new_products true ' +
        'only when the person said to add the products that are not in their list. Relay the returned summary verbatim.',
      inputSchema: {
        type: 'object',
        properties: {
          reading: { type: 'integer', description: 'The reading number (Photo reading #N)' },
          supplier: { type: 'string', description: 'Supplier name, when the paper has none or the person gave another' },
          add_new_products: { type: 'boolean', description: 'Create the products that are not in the shop with the order' },
          shop_id: { type: 'string', description: "Warehouse id (defaults to the person's shop)" },
          remarks: { type: 'string' },
        },
        required: ['reading'],
      },
      requiredPermission: 'purchase_order:create',
      featureFlag: 'purchase',
      requiredModule: 'purchase-orders',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draftFromTool(ctx, input, 'purchase_order'),
    });
    this.registry.register({
      name: 'draft_goods_receipt_from_reading',
      id: GR_TYPE,
      description:
        'Draft a goods receipt from a photo reading of goods that arrived with no bill (the "Photo reading #N" in the conversation). Give ' +
        'the reading number: the lines and figures come from the reading itself, so never retype them. The person approves the draft first, ' +
        'and posts it to stock after that. Relay the returned summary verbatim.',
      inputSchema: {
        type: 'object',
        properties: {
          reading: { type: 'integer', description: 'The reading number (Photo reading #N)' },
          supplier: { type: 'string', description: 'Supplier name, when the paper has none or the person gave another' },
          add_new_products: { type: 'boolean', description: 'Create the products that are not in the shop with the receipt' },
          shop_id: { type: 'string', description: "Warehouse id (defaults to the person's shop)" },
        },
        required: ['reading'],
      },
      requiredPermission: 'goods_receipt:create',
      featureFlag: 'purchase',
      requiredModule: MODULE_OF.goods_receipt,
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draftFromTool(ctx, input, 'goods_receipt'),
    });
    this.registry.register({
      name: 'draft_products_from_reading',
      id: PRODUCTS_TYPE,
      description:
        'Draft new products from a photo reading of a product or price list (the "Photo reading #N" in the conversation). Give ' +
        'the reading number: names and prices come from the reading itself, so never retype them. This does NOT add anything; ' +
        'the person approves the draft first. price_is says what the price on the paper is: selling (a product or price list) ' +
        'or purchase (a bill or order). Relay the returned summary verbatim.',
      inputSchema: {
        type: 'object',
        properties: {
          reading: { type: 'integer', description: 'The reading number (Photo reading #N)' },
          price_is: { type: 'string', enum: ['selling', 'purchase'], description: 'What the prices on the paper are' },
        },
        required: ['reading'],
      },
      requiredPermission: 'product:write',
      featureFlag: 'stock',
      requiredModule: 'products',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draftFromTool(ctx, input, 'add_products'),
    });
    for (const [name, action, what] of [
      ['draft_sales_order_from_reading', 'sales_order', 'sales order'],
      ['draft_quotation_from_reading', 'quotation', 'quotation'],
    ] as const) {
      this.registry.register({
        name,
        id: DRAFT_KINDS[action].type,
        description:
          `Draft a ${what} for a customer from a photo reading (the "Photo reading #N" in the conversation). Give the reading ` +
          'number: the lines, quantities and prices come from the reading itself, so never retype them. This does NOT create ' +
          'anything; the person approves the draft first. A customer not on file is added when they approve. customer is only ' +
          'needed when the paper does not name one. Relay the returned summary verbatim.',
        inputSchema: {
          type: 'object',
          properties: {
            reading: { type: 'integer', description: 'The reading number (Photo reading #N)' },
            customer: { type: 'string', description: 'Customer name, when the paper has none or the person gave another' },
            shop_id: { type: 'string', description: "Warehouse id (defaults to the person's shop)" },
            remarks: { type: 'string' },
          },
          required: ['reading'],
        },
        requiredPermission: 'shop:write',
        featureFlag: 'sales',
        requiredModule: MODULE_OF[action],
        version: 1,
        confirmationRequired: true,
        costLevel: 'low',
        auditRequired: true,
        handler: (ctx, input) => this.draftFromTool(ctx, input, action),
      });
    }
    this.registry.register({
      name: 'draft_stocktake_from_reading',
      id: COUNT_TYPE,
      description:
        'Draft a stock count from a photo reading of a count sheet (the "Photo reading #N" in the conversation). Give the reading ' +
        'number: the counted quantities come from the reading itself, so never retype them. Only the products on the sheet are ' +
        'counted. This does NOT change stock: the person chooses who approves it (never choose for them), approves the draft, ' +
        'and the count is then sent to that person. Relay the returned summary verbatim.',
      inputSchema: {
        type: 'object',
        properties: {
          reading: { type: 'integer', description: 'The reading number (Photo reading #N)' },
          shop_id: { type: 'string', description: "Warehouse id (defaults to the person's shop)" },
          remarks: { type: 'string' },
        },
        required: ['reading'],
      },
      requiredPermission: 'shop:write',
      featureFlag: 'stock',
      requiredModule: 'warehouse',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draftFromTool(ctx, input, 'stocktake'),
    });
    for (const [name, action, description] of [
      [
        'draft_opening_stock_from_reading',
        'opening_stock',
        'Draft opening stock from a photo reading of a stock list (the "Photo reading #N" in the conversation). Approving REPLACES ' +
          'the stock on hand of each listed product with the figure on the paper; products not on the paper are not touched.',
      ],
      [
        'draft_price_change_from_reading',
        'price_change',
        'Draft new selling prices from a photo reading of a price list (the "Photo reading #N" in the conversation), for products ' +
          'already in the shop.',
      ],
    ] as const) {
      this.registry.register({
        name,
        id: DRAFT_KINDS[action].type,
        description: `${description} Give the reading number: the figures come from the reading itself, so never retype them. The person approves the draft first. Relay the returned summary verbatim.`,
        inputSchema: {
          type: 'object',
          properties: {
            reading: { type: 'integer', description: 'The reading number (Photo reading #N)' },
            shop_id: { type: 'string', description: "Warehouse id (defaults to the person's shop)" },
          },
          required: ['reading'],
        },
        requiredPermission: 'product:write',
        featureFlag: 'stock',
        requiredModule: MODULE_OF[action],
        version: 1,
        confirmationRequired: true,
        // Both replace figures across many products at once.
        phoneConfirm: true,
        costLevel: 'low',
        auditRequired: true,
        handler: (ctx, input) => this.draftFromTool(ctx, input, action),
      });
    }
    for (const kind of NOTE_KINDS) {
      this.registry.register({
        name: kind.tool,
        id: DRAFT_KINDS[kind.action].type,
        description:
          `Draft a ${kind.what} from a photo reading (the "Photo reading #N" in the conversation). Give the reading number: the ` +
          'lines and figures come from the reading itself, so never retype them. The person approves the draft first; never ' +
          'pick a record or a reason for them. The customer or supplier is only needed when the paper does not name one. ' +
          'Relay the returned summary verbatim.',
        inputSchema: {
          type: 'object',
          properties: {
            reading: { type: 'integer', description: 'The reading number (Photo reading #N)' },
            [isCustomerDoc(kind.action) ? 'customer' : 'supplier']: { type: 'string', description: 'The name, when the paper has none or the person gave another' },
            shop_id: { type: 'string', description: "Warehouse id (defaults to the person's shop)" },
          },
          required: ['reading'],
        },
        requiredPermission: typeof kind.permission === 'string' ? kind.permission : [...kind.permission],
        featureFlag: kind.flag,
        requiredModule: MODULE_OF[kind.action],
        version: 1,
        confirmationRequired: true,
        // A supplier bill receives the goods and records money owed in one approval.
        phoneConfirm: kind.action === 'supplier_bill',
        costLevel: 'low',
        auditRequired: true,
        handler: (ctx, input) => this.draftFromTool(ctx, input, kind.action),
      });
    }
    this.registry.register({
      name: 'draft_goods_issue_from_reading',
      id: DRAFT_KINDS.goods_issue.type,
      description:
        'Draft a goods issue from a photo reading of a stock slip (the "Photo reading #N" in the conversation): stock leaving the ' +
        'warehouse for a shop, department or use. Give the reading number: products, quantities and units come from the reading ' +
        'itself (on the Guest house template 400 g of a product kept in kg becomes 0.4 kg; elsewhere a unit the product is not kept in is refused), so never retype them. This does NOT change stock: the person ' +
        'chooses the purpose (never choose for them) and approves, and approving POSTS the issue at once, so stock goes down. ' +
        'Relay the returned summary verbatim.',
      inputSchema: {
        type: 'object',
        properties: {
          reading: { type: 'integer', description: 'The reading number (Photo reading #N)' },
          shop_id: { type: 'string', description: "Warehouse the stock leaves (defaults to the person's shop)" },
          remarks: { type: 'string' },
        },
        required: ['reading'],
      },
      requiredPermission: 'goods_issue:create',
      featureFlag: 'stock',
      requiredModule: 'goods-issues',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draftFromTool(ctx, input, 'goods_issue'),
    });
    this.registry.register({
      name: 'draft_stock_return_from_reading',
      id: DRAFT_KINDS.gi_return.type,
      description:
        'Draft an unused stock return from a photo reading of a return slip (the "Photo reading #N" in the conversation): extra or unused ' +
        'stock coming back from a shop or department to the warehouse, against the goods issues it left on. Give the reading number: ' +
        'products, quantities, units, conditions and GI numbers come from the reading itself (400 g of a product kept in kg becomes ' +
        '0.4 kg on the Guest house template; elsewhere a unit the product is not kept in is refused), so never retype them. Never more than was issued minus earlier returns. This does NOT change stock until the person ' +
        'approves; approving puts good stock back on the shelf and writes damaged or expired stock off. If a condition is missing ask ' +
        'the person ONE short question (good, opened, damaged or expired) and use edit_draft. Relay the returned summary verbatim.',
      inputSchema: {
        type: 'object',
        properties: {
          reading: { type: 'integer', description: 'The reading number (Photo reading #N)' },
          shop_id: { type: 'string', description: "Warehouse the stock comes back to (defaults to the person's shop)" },
          remarks: { type: 'string' },
        },
        required: ['reading'],
      },
      requiredPermission: 'goods_issue:create',
      featureFlag: 'stock',
      requiredModule: 'goods-issues',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draftFromTool(ctx, input, 'gi_return'),
    });
    this.registry.register({
      name: 'edit_draft',
      id: EDIT_TYPE,
      description:
        'Change the draft that is waiting for approval when it came from a photo reading: a quantity, a rate, a selling price, a ' +
        'name, remove or restore a line, pick another product for a line, add the new products, record a product list\'s quantities as opening stock (record_opening_stock), confirm a line the person ' +
        'checked, or the date, remarks, supplier, customer, or what the draft asks to be chosen (approver, document, location, reason). Use the line numbers shown in the draft. Several changes go in one call. ' +
        'Relay the returned summary verbatim.',
      inputSchema: {
        type: 'object',
        properties: {
          edits: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              properties: {
                op: { type: 'string', enum: ['set', 'remove', 'restore', 'use_product', 'make_new', 'confirm', 'add_new_products', 'selling_price_same_as_purchase', 'record_opening_stock', 'header'] },
                line: { type: 'integer', description: 'The line number in the draft' },
                field: { type: 'string', description: 'set: quantity, rate, sellingPrice, unit, name, pack (how many of the stock unit are in one box) or expiry. header: date, remarks, supplier, customer, approver, document or reason' },
                value: { description: 'The new value' },
                productId: { type: 'string', description: 'use_product: the product to use' },
                label: { type: 'string', description: 'use_product: its name' },
              },
              required: ['op'],
            },
          },
        },
        required: ['edits'],
      },
      requiredPermission: ['purchase_order:create', 'product:write', 'shop:write', 'billing:write'],
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.editFromTool(ctx, input),
    });

    this.executor.registerRunner({
      name: STEP_PRODUCTS,
      blockers: (payload) => blockersOf(payload),
      run: async (user, payload) => this.createProducts(user, payload as unknown as ReadingDraft),
      verify: (result) => {
        const r = result as CreatedProducts;
        if (!Array.isArray(r?.created) || r.created.some((c) => !c.productId)) throw new Error('Adding the products returned an unexpected result');
      },
      describe: (result) => {
        const created = (result as CreatedProducts).created;
        return created.length ? `✅ Added ${created.length} new product${created.length === 1 ? '' : 's'}: ${created.map((c) => c.productCode).join(', ')}.` : '';
      },
    });
    this.executor.registerRunner({
      name: STEP_SUPPLIER,
      blockers: (payload) => blockersOf(payload),
      run: async (user, payload, task, step) => this.ensureSupplier(user, payload as unknown as ReadingDraft, `agent-task:${task.id}:${step.order}`),
      verify: (result) => {
        const r = result as CreatedSupplier;
        if (r?.created && !r.supplierId) throw new Error('Adding the supplier returned an unexpected result');
      },
      describe: (result) => ((result as CreatedSupplier).created ? `✅ Added supplier *${(result as CreatedSupplier).name}*.` : ''),
    });
    this.executor.registerRunner({
      name: STEP_PO,
      blockers: (payload) => blockersOf(payload),
      run: async (user, payload, task, step, earlier) => this.createPurchaseOrder(user, payload as unknown as ReadingDraft, task, step.order, earlier[STEP_PRODUCTS] as CreatedProducts | undefined, earlier[STEP_SUPPLIER] as CreatedSupplier | undefined),
      verify: (result) => {
        const po = result as { id?: string; poNumber?: string };
        if (!po?.id || !po?.poNumber) throw new Error('PO creation returned an unexpected result shape');
      },
      describe: (result) => {
        const po = result as { poNumber?: string; totalValue?: unknown };
        const total = Number(po.totalValue ?? 0);
        return `✅ Purchase order *${po.poNumber}* created (total ₹${Number.isFinite(total) ? total.toLocaleString('en-IN') : String(po.totalValue)}).`;
      },
    });
    this.executor.registerRunner({
      name: STEP_GR,
      blockers: (payload) => blockersOf(payload),
      run: async (user, payload, task, step, earlier) => this.documents.receiveList(user, payload as unknown as ReadingDraft, (earlier[STEP_PRODUCTS] as CreatedProducts | undefined)?.created ?? [], `agent-task:${task.id}:${step.order}`),
      verify: (result) => {
        const gr = result as { id?: string; grNumber?: string };
        if (!gr?.id || !gr?.grNumber) throw new Error('GR creation returned an unexpected result shape');
      },
      describe: (result) => `✅ Goods receipt *${(result as { grNumber: string }).grNumber}* saved. Tap *Post to stock* to add the goods to your stock.`,
    });
    this.registerCountRunners();
    this.registerGoodsIssueRunner();
    this.registerStockReturnRunner();
    this.executor.registerRunner({
      name: 'reading.receive_goods',
      blockers: (payload) => blockersOf(payload),
      run: async (user, payload, task, step) => {
        // Checked before anything is received, so a plan that cannot take the bill takes no goods either.
        await this.subscriptions.assertTrialDocumentCap(user.companyId, 'supplier_bills');
        return this.documents.receiveGoods(user, payload as unknown as ReadingDraft, `agent-task:${task.id}:${step.order}`);
      },
      verify: (result) => {
        if (!(result as { id?: string })?.id) throw new Error('Receiving the goods returned an unexpected result');
      },
      describe: () => '',
    });
    this.executor.registerRunner({
      name: 'reading.post_receipt',
      run: (user, _payload, task, step, earlier) => this.documents.postReceipt(user, earlier['reading.receive_goods'] as { id: string; grNumber: string | null }, `agent-task:${task.id}:${step.order}`),
      verify: (result) => {
        if (!(result as { id?: string })?.id) throw new Error('Posting the goods receipt returned an unexpected result');
      },
      describe: (result) => {
        const number = (result as { grNumber: string | null }).grNumber;
        return number ? `✅ Goods receipt *${number}* posted: the goods are in stock.` : '';
      },
    });
    for (const kind of NOTE_KINDS) {
      this.executor.registerRunner({
        name: kind.step,
        blockers: (payload) => blockersOf(payload),
        run: async (user, payload, task, step, earlier) => {
          const draft = payload as unknown as ReadingDraft;
          const key = `agent-task:${task.id}:${step.order}`;
          if (kind.action === 'customer_return') return this.documents.customerReturn(user, draft, `From photo reading #${draft.readingNumber} (task #${task.taskNumber})`);
          if (kind.action === 'delivery_note') return this.documents.deliveryNote(user, draft, key);
          if (kind.action === 'supplier_return') return this.documents.supplierReturn(user, draft, key);
          const receipt = earlier['reading.post_receipt'] as { id: string };
          return this.documents.supplierBill(user, draft, receipt.id, key);
        },
        verify: (result) => {
          if (!(result as { id?: string })?.id) throw new Error(`${kind.title} creation returned an unexpected result`);
        },
        describe: (result) => `✅ ${kind.title} *${(result as unknown as Record<string, string>)[kind.number]}* ${kind.action === 'supplier_bill' ? 'recorded' : 'created as a draft'}.`,
      });
    }
    this.executor.registerRunner({
      name: STEP_STOCK,
      blockers: (payload) => blockersOf(payload),
      run: async (user, payload) => {
        const draft = payload as unknown as ReadingDraft;
        return this.products.setStockOnHand(user, draft.shop.id, activeLines(draft).map((l) => ({ productId: l.productId!, quantity: stockQuantity(l) })), `From photo reading #${draft.readingNumber}`);
      },
      verify: (result) => {
        if (typeof (result as { changed?: unknown })?.changed !== 'number') throw new Error('Setting the stock returned an unexpected result');
      },
      describe: (result) => {
        const r = result as { changed: number; unchanged: number };
        return `✅ Stock replaced for ${r.changed} product${r.changed === 1 ? '' : 's'}${r.unchanged ? ` (${r.unchanged} already had that figure)` : ''}.`;
      },
    });
    this.executor.registerRunner({
      name: STEP_PRICES,
      blockers: (payload) => blockersOf(payload),
      // Setting a price again changes nothing, so a retry after a failure partway is safe.
      run: async (user, payload) => {
        const lines = activeLines(payload as unknown as ReadingDraft);
        for (const line of lines) await this.products.update(user, line.productId!, { sellingPrice: line.sellingPrice! } as never);
        return { changed: lines.length };
      },
      verify: (result) => {
        if (typeof (result as { changed?: unknown })?.changed !== 'number') throw new Error('Changing the prices returned an unexpected result');
      },
      describe: (result) => {
        const n = (result as { changed: number }).changed;
        return `✅ Selling price changed for ${n} product${n === 1 ? '' : 's'}.`;
      },
    });
    this.executor.registerRunner({
      name: STEP_CUSTOMER,
      blockers: (payload) => blockersOf(payload),
      run: async (user, payload) => this.ensureCustomer(user, payload as unknown as ReadingDraft),
      verify: (result) => {
        if (!(result as CreatedCustomer)?.customerId) throw new Error('Adding the customer returned an unexpected result');
      },
      describe: (result) => {
        const r = result as CreatedCustomer;
        return r.created ? `✅ Added the customer *${r.name}*.` : '';
      },
    });
    this.executor.registerRunner({
      name: STEP_SO,
      blockers: (payload) => blockersOf(payload),
      run: async (user, payload, task, step, earlier) => {
        const draft = payload as unknown as ReadingDraft;
        await this.subscriptions.assertTrialDocumentCap(user.companyId, 'sales_orders');
        return this.salesOrders.create(user, withRecordFields(draft.recordFields, 'sales', {
          shopId: draft.shop.id,
          orderDate: draft.poDate,
          customerId: (earlier[STEP_CUSTOMER] as CreatedCustomer).customerId,
          currency: 'INR',
          ...(draft.remarks ? { remarks: draft.remarks } : {}),
          items: saleItems(draft, earlier[STEP_PRODUCTS] as CreatedProducts | undefined),
          idempotencyKey: `agent-task:${task.id}:${step.order}`,
        }) as never);
      },
      verify: (result) => {
        const so = result as { id?: string; soNumber?: string };
        if (!so?.id || !so?.soNumber) throw new Error('SO creation returned an unexpected result shape');
      },
      describe: (result) => `✅ Sales order *${(result as { soNumber?: string }).soNumber}* created as a draft. Confirm it when it is final.`,
    });
    this.executor.registerRunner({
      name: STEP_QUOTE,
      blockers: (payload) => blockersOf(payload),
      run: async (user, payload, task, step, earlier) => {
        const draft = payload as unknown as ReadingDraft;
        return this.quotations.create(user, {
          shopId: draft.shop.id,
          quoteDate: draft.poDate,
          customerId: (earlier[STEP_CUSTOMER] as CreatedCustomer).customerId,
          ...(draft.remarks ? { remarks: draft.remarks } : {}),
          items: saleItems(draft, earlier[STEP_PRODUCTS] as CreatedProducts | undefined),
          idempotencyKey: `agent-task:${task.id}:${step.order}`,
        } as never);
      },
      verify: (result) => {
        const q = result as { id?: string; quoteNumber?: string };
        if (!q?.id || !q?.quoteNumber) throw new Error('Quotation creation returned an unexpected result shape');
      },
      describe: (result) => `✅ Quotation *${(result as { quoteNumber?: string }).quoteNumber}* created as a draft. You can check and send it under Sales.`,
    });
  }

  private registerStockReturnRunner(): void {
    this.executor.registerRunner({
      name: 'reading.create_gi_return',
      blockers: (payload) => blockersOf(payload),
      // Create and post both take a key from the task step, so a retried step replays the first of each instead of returning stock twice.
      run: async (user, payload, task, step) => {
        const draft = payload as unknown as ReadingDraft;
        if (!this.goodsIssueReturns) throw new Error('Goods issue returns are not available');
        const key = `agent-task:${task.id}:${step.order}`;
        const created = await this.goodsIssueReturns.create(
          user,
          {
            returnDate: draft.poDate,
            shopId: draft.shop.id,
            remarks: draft.remarks ?? `From photo reading #${draft.readingNumber}`,
            source: 'WHATSAPP',
            items: activeLines(draft).map((l) => ({ productId: l.productId!, quantity: l.back?.quantity ?? l.quantity!, uom: l.back?.unit ?? l.unit ?? '', condition: l.condition!, giNumber: l.giRef ?? null })),
          },
          key,
        );
        return created.status === 'POSTED' ? created : this.goodsIssueReturns.post(user, created.id, key);
      },
      verify: (result) => {
        const row = result as { id?: string; status?: string };
        if (!row?.id || row.status !== 'POSTED') throw new Error('Goods issue return did not reach POSTED status');
      },
      describe: (result) => `✅ Unused stock return *${(result as { returnNumber?: string }).returnNumber ?? ''}* posted: good stock is back on the shelf, damaged or expired stock was written off.`,
    });
  }

  private registerGoodsIssueRunner(): void {
    this.executor.registerRunner({
      name: 'reading.create_goods_issue',
      blockers: (payload) => blockersOf(payload),
      // Create and post both take a key from the task step, so a retried step replays the first of each instead of issuing stock twice.
      run: async (user, payload, task, step) => {
        const draft = payload as unknown as ReadingDraft;
        if (!this.goodsIssues) throw new Error('Goods issues are not available');
        const key = `agent-task:${task.id}:${step.order}`;
        const issueType = draft.asks?.find((a) => a.field === 'reason')?.chosen?.id;
        if (!issueType) throw new Error('The purpose of the goods issue was not chosen');
        const created = (await this.goodsIssues.create(
          user,
          withRecordFields(draft.recordFields, 'goods-issues', {
            giDate: draft.poDate,
            shopId: draft.shop.id,
            issueType,
            ...(issueType === 'Others' || issueType === 'Usage' ? { otherReason: draft.remarks ?? `From photo reading #${draft.readingNumber}` } : {}),
            remarks: draft.remarks ?? `From photo reading #${draft.readingNumber}`,
            items: activeLines(draft).map((l) => ({ productId: l.productId!, quantity: l.issue?.quantity ?? l.quantity!, uom: l.issue?.unit ?? l.unit ?? '' })),
          }),
          key,
        )) as { id?: string; status?: string };
        if (!created?.id) throw new Error('Goods issue creation returned an unexpected result shape');
        return created.status === 'POSTED' ? created : this.goodsIssues.post(user, created.id, key);
      },
      verify: (result) => {
        const row = result as { id?: string; status?: string };
        if (!row?.id || row.status !== 'POSTED') throw new Error('Goods issue did not reach POSTED status');
      },
      describe: (result) => `✅ Goods issue *${(result as { giNumber?: string }).giNumber ?? ''}* posted: the stock has left the warehouse. You can find it under Stock → Send stock.`,
    });
  }

  private registerCountRunners(): void {
    this.executor.registerRunner({
      name: STEP_COUNT,
      blockers: (payload) => blockersOf(payload),
      run: async (user, payload) => {
        const draft = payload as unknown as ReadingDraft;
        const productIds = activeLines(draft).map((l) => l.productId!);
        // Before anything is created: a product another count is counting cannot be counted here.
        const clashes = await this.stocktakes.clashes(this.prisma, user.companyId!, draft.shop.id, productIds);
        if (clashes.length) {
          throw new Error(`${clashes.map((c) => c.productCode).join(', ')} already being counted in ${[...new Set(clashes.map((c) => c.sessionNumber))].join(', ')}. Finish or cancel that count first.`);
        }
        // Only what is on the sheet: a full count would read every other product as zero.
        const session = await this.stocktakes.create({ ...user, shopId: draft.shop.id }, {
          countType: 'PRODUCT',
          name: `WhatsApp photo count #${draft.readingNumber}`,
          productIds,
          approvalAssigneeId: approverOf(draft).id,
          remarks: draft.remarks ?? `From photo reading #${draft.readingNumber}`,
        } as never);
        return { id: session.id, sessionNumber: session.sessionNumber };
      },
      verify: (result) => {
        if (!(result as CreatedCount)?.id) throw new Error('Starting the count returned an unexpected result');
      },
      describe: () => '',
    });
    this.executor.registerRunner({
      name: STEP_COUNT_SEND,
      blockers: (payload) => blockersOf(payload),
      // Its own step so a retry carries on with the count already started instead of starting a second one.
      run: async (user, payload, _task, _step, earlier) => {
        const draft = payload as unknown as ReadingDraft;
        const { id, sessionNumber } = earlier[STEP_COUNT] as CreatedCount;
        const session = await this.stocktakes.get(user, id);
        if (session.status !== 'PENDING_APPROVAL') {
          for (const line of activeLines(draft)) {
            const item = session.items.find((i) => i.productId === line.productId);
            if (!item) throw new Error(`Line ${line.index} (${line.name}) is not part of count ${sessionNumber}`);
            await this.stocktakes.updateItem(user, id, item.id, { countedQty: stockQuantity(line) });
          }
          await this.stocktakes.submit(user, id);
        }
        return { sessionNumber, approver: approverOf(draft).label };
      },
      verify: (result) => {
        if (!(result as { sessionNumber?: string })?.sessionNumber) throw new Error('Sending the count returned an unexpected result');
      },
      describe: (result) => {
        const r = result as { sessionNumber: string; approver: string };
        return `✅ Stock count *${r.sessionNumber}* sent to ${r.approver} for approval. Stock changes when it is approved.`;
      },
    });
  }

  /** People who may approve a count: active members, other than the counter, whose role may change stock. */
  private async countApprovers(companyId: string, userId: string): Promise<Array<{ id: string; label: string }>> {
    const members = await this.prisma.companyMembership.findMany({
      where: { ...paidMemberships(companyId), userId: { not: userId }, user: { isActive: true, deletedAt: null } },
      select: { role: true, user: { select: { id: true, name: true } } },
      orderBy: { user: { name: 'asc' } },
      take: 50,
    });
    const allowed: Array<{ id: string; label: string }> = [];
    // Each role's permissions are read once, however many members hold it.
    const mayWrite = new Map<string, boolean>();
    for (const { role } of members) {
      if (!mayWrite.has(role.id)) mayWrite.set(role.id, (await resolveRolePermissions(this.prisma, companyId, role)).includes('shop:write'));
    }
    for (const m of members) {
      if (mayWrite.get(m.role.id)) allowed.push({ id: m.user.id, label: m.user.name });
    }
    return allowed;
  }

  /** Every line in its product's own units, at its own price where none was given (see `settleUnits`). */
  private async settle(draft: ReadingDraft): Promise<void> {
    if (!settlesUnits(draft.action)) return;
    const ids = [...new Set(draft.lines.flatMap((l) => (l.productId ? [l.productId] : [])))];
    if (!ids.length) return;
    const rows = await this.prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, ...UNIT_FACTS, purchasePrice: true, sellingPrice: true, expiryTracking: true } });
    const priceOf = (p: (typeof rows)[number]) => (isSale(draft.action) || draft.action === 'customer_return' ? p.sellingPrice : p.purchasePrice);
    settleUnits(draft, new Map(rows.map((p) => [p.id, { uom: p.uom, units: p.units, expiryTracking: p.expiryTracking, price: priceOf(p) == null ? null : Number(priceOf(p)) }])));
  }

  /** Fills in what only the database knows about each line's product: what it is now, and why it cannot be changed here. */
  private async annotate(draft: ReadingDraft): Promise<void> {
    // A sales order says what the warehouse has; nothing more is checked for orders and quotations.
    if (draft.action === 'sales_order') await this.annotateStock(draft);
    // Everything that changes or sends only products already in the shop (orders and quotations check nothing more).
    if (!ownProductsOnly(draft.action)) return;
    const ids = draft.lines.map((l) => l.productId).filter((id): id is string => Boolean(id));
    if (!ids.length) return;
    const [products, plants] = await Promise.all([
      this.prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, isSerialised: true, isActive: true, expiryTracking: true, sellingPrice: true } }),
      isStockFigure(draft.action) ? this.prisma.productPlant.findMany({ where: { shopId: draft.shop.id, isActive: true, productId: { in: ids } }, select: { productId: true } }) : Promise.resolve([]),
    ]);
    const byId = new Map(products.map((p) => [p.id, p]));
    const here = new Set(plants.map((p) => p.productId));
    const onHand = draft.action === 'opening_stock' ? await this.products.stockOnHand(draft.shop.id, ids.filter((id) => here.has(id))) : new Map<string, number>();
    for (const line of draft.lines) {
      const product = line.productId ? byId.get(line.productId) : undefined;
      let problem: string | null = null;
      if (product && !product.isActive) problem = 'no longer active: leave it out';
      else if (product && draft.action === 'goods_issue' && product.isSerialised) problem = 'tracked by serial number: issue it from the Send stock page, where its serial numbers can be picked';
      else if (product && isStockFigure(draft.action)) {
        if (!here.has(product.id)) problem = 'not stocked in this warehouse: leave it out';
        else if (product.isSerialised) problem = `tracked by serial number: ${draft.action === 'stocktake' ? 'count it on the Stocktake page' : 'add its stock by serial'}`;
        else if (draft.action === 'opening_stock' && product.expiryTracking === 'MANDATORY') problem = 'needs a batch and expiry date: add its stock on the product page';
      }
      line.problem = problem;
      line.was = !product ? null : draft.action === 'price_change' ? Number(product.sellingPrice) : draft.action === 'opening_stock' ? (onHand.get(product.id) ?? null) : null;
    }
    if (draft.action === 'goods_issue') await this.annotateIssue(draft);
    if (draft.action === 'gi_return') await this.annotateReturn(draft);
  }

  /**
   * An unused-stock return's lines checked against what was really issued from this warehouse: in the product's own unit,
   * against the issues the line names (or the latest), never more than issued minus earlier returns, and what the stock
   * becomes once it is back. A line that cannot go back is stopped here, not refused when the stock is posted.
   */
  private async annotateReturn(draft: ReadingDraft): Promise<void> {
    for (const line of draft.lines) line.back = null;
    const lines = draft.lines.filter((l) => !l.removed && l.productId && l.quantity !== null && l.quantity > 0);
    if (!lines.length || !this.goodsIssueReturns) return;
    const ids = [...new Set(lines.map((l) => l.productId!))];
    const owners = await this.prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, companyId: true, expiryTracking: true } });
    const company = new Map(owners.map((p) => [p.id, p.companyId]));
    const batchTracked = new Set(owners.filter((p) => p.expiryTracking === 'MANDATORY').map((p) => p.id));
    const converted: Array<{ line: (typeof lines)[number]; quantity: number; unit: string }> = [];
    for (const line of lines) {
      if (batchTracked.has(line.productId!)) {
        if (!line.problem) line.problem = 'needs its batch and expiry date: return it from the app, not by quantity';
        continue;
      }
      try {
        const [stock] = await toStockIssueLines(this.prisma, company.get(line.productId!)!, [{ productId: line.productId!, quantity: line.quantity!, uom: line.unit }], { strict: true, word: stockUnitWord });
        converted.push({ line, quantity: stock!.quantity, unit: stock!.uom });
      } catch (err) {
        if (!(err instanceof Error)) throw err;
        if (!line.problem) line.problem = err.message.replace(/^Line \d+: /, '');
      }
    }
    if (!converted.length) return;
    const outstanding = await this.goodsIssueReturns.outstanding(this.prisma, draft.shop.id, converted.map((c) => c.line.productId!));
    const label = (id: string) => draft.lines.find((l) => l.productId === id)?.label ?? 'this product';
    const placed = allocateReturn(converted.map((c) => ({ productId: c.line.productId!, quantity: c.quantity, giRef: c.line.giRef ?? null })), outstanding, label);
    let onHand: Map<string, number>;
    try {
      onHand = await this.products.stockOnHand(draft.shop.id, ids);
    } catch (err) {
      this.logger.warn(`Could not read stock for a return draft: ${err instanceof Error ? err.message : String(err)}`);
      onHand = new Map();
    }
    const stays = new Map<string, number>();
    converted.forEach((c, i) => {
      const why = placed.problems.get(i);
      const out = (outstanding.get(c.line.productId!) ?? []).reduce((sum, o) => sum + o.outstanding, 0);
      if (why) {
        if (!c.line.problem) c.line.problem = why;
        return;
      }
      const goesToShelf = c.line.condition ? !isWrittenOff(c.line.condition) : true;
      if (goesToShelf) stays.set(c.line.productId!, (stays.get(c.line.productId!) ?? 0) + c.quantity);
      const have = onHand.get(c.line.productId!);
      c.line.back = { quantity: c.quantity, unit: c.unit, outstanding: Math.round(out * 1000) / 1000, after: have === undefined ? null : Math.round((have + (stays.get(c.line.productId!) ?? 0)) * 1000) / 1000 };
    });
  }

  /**
   * A goods issue's lines in the product's own unit, and what is left after each: 2 kg on hand and 400 g written is
   * 0.4 KG with 1.6 KG left. A unit the product cannot be issued in, or more than the warehouse holds, stops the line
   * (the person fixes the unit or the quantity, or leaves it out) instead of being refused when the stock is posted.
   */
  private async annotateIssue(draft: ReadingDraft): Promise<void> {
    const lines = draft.lines.filter((l) => !l.removed && l.productId && l.quantity !== null && l.quantity > 0);
    for (const line of draft.lines) line.issue = null;
    if (!lines.length) return;
    const ids = [...new Set(lines.map((l) => l.productId!))];
    const owners = await this.prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, companyId: true } });
    const company = new Map(owners.map((p) => [p.id, p.companyId]));
    let onHand: Map<string, number>;
    try {
      onHand = await this.products.stockOnHand(draft.shop.id, ids);
    } catch (err) {
      this.logger.warn(`Could not read stock for a goods issue draft: ${err instanceof Error ? err.message : String(err)}`);
      onHand = new Map();
    }
    const issued = new Map<string, number>();
    for (const line of lines) {
      try {
        const [stock] = await toStockIssueLines(this.prisma, company.get(line.productId!)!, [{ productId: line.productId!, quantity: line.quantity!, uom: line.unit }], { strict: true, word: stockUnitWord });
        const total = (issued.get(line.productId!) ?? 0) + stock!.quantity;
        issued.set(line.productId!, total);
        const have = onHand.get(line.productId!);
        const left = have === undefined ? null : Math.round((have - total) * 1000) / 1000;
        line.issue = { quantity: stock!.quantity, unit: stock!.uom, left };
        if (have !== undefined && left !== null && left < 0 && !line.problem) line.problem = `only ${have} ${stock!.uom} in stock here, so ${total} ${stock!.uom} cannot be issued`;
      } catch (err) {
        if (!(err instanceof Error)) throw err;
        if (!line.problem) line.problem = err.message.replace(/^Line \d+: /, '');
      }
    }
  }

  /** What this warehouse has of each product on a sales order, for the summary to say. A product it cannot read is left unsaid, not guessed. */
  private async annotateStock(draft: ReadingDraft): Promise<void> {
    const ids = [...new Set(draft.lines.filter((l) => !l.removed).map((l) => l.productId).filter((id): id is string => Boolean(id)))];
    if (!ids.length) return;
    let onHand: Map<string, number>;
    try {
      onHand = await this.products.stockOnHand(draft.shop.id, ids);
    } catch (err) {
      this.logger.warn(`Could not read stock for a sales order draft: ${err instanceof Error ? err.message : String(err)}`);
      for (const line of draft.lines) line.inStock = null;
      return;
    }
    for (const line of draft.lines) line.inStock = line.productId ? (onHand.get(line.productId) ?? null) : null;
  }

  /** A purchase order's supplier: found by name, or marked to be added with the order when the person may add one. */
  private async annotateSupplier(user: RequestUser, draft: ReadingDraft): Promise<void> {
    if (!isBuying(draft.action)) return;
    const name = draft.supplier.name?.trim();
    if (!name) {
      draft.supplier.create = false;
      return;
    }
    if (!draft.supplier.id) {
      const found = await this.supplierNamed(user.companyId!, name);
      if (found) draft.supplier = { ...draft.supplier, id: found.id, name: found.name, ...(normalizeName(found.name) === normalizeName(name) ? {} : { said: name.slice(0, 60) }) };
    }
    draft.supplier.create = draft.action === 'purchase_order' && !draft.supplier.id && (await this.mayAddSuppliers(user, draft.shop.id));
  }

  /** The supplier on file a name means, however it is written ("Kumar Agency", "kumar", with an address behind it); null when none or several fit. */
  private async supplierNamed(companyId: string, name: string): Promise<{ id: string; name: string } | null> {
    const rows = await this.prisma.supplier.findMany({ where: { companyId, isActive: true }, select: { id: true, supplierName: true, taxId: true, phone: true }, take: 20_000 });
    // The one written exactly so comes first: two spellings close to each other would otherwise tie and neither be taken.
    const exact = rows.filter((r) => r.supplierName.trim().toLowerCase() === name.trim().toLowerCase());
    const match = exact.length === 1 ? null : matchParty({ name, gstin: null, phone: null }, rows.map((r) => ({ id: r.id, name: r.supplierName, gstin: r.taxId, phone: r.phone })));
    const row = match ? rows.find((r) => r.id === (match.id ?? match.onlyFit)) : exact[0];
    return row ? { id: row.id, name: row.supplierName } : null;
  }

  private async mayAddSuppliers(user: RequestUser, shopId: string): Promise<boolean> {
    if (!user.permissions.includes('supplier:write')) return false;
    return this.modules.assertEnabled(user.companyId!, shopId, 'suppliers').then(
      () => true,
      () => false,
    );
  }

  private async ensureSupplier(user: RequestUser, draft: ReadingDraft, key: string): Promise<CreatedSupplier> {
    const name = draft.supplier.name?.trim() ?? '';
    if (!draft.supplier.create || draft.supplier.id || !name) return { supplierId: draft.supplier.id, name, created: false };
    // The first step: an order the plan or the approver cannot take adds nothing at all.
    await this.subscriptions.assertTrialDocumentCap(user.companyId, 'purchase_orders');
    if (!(await this.mayAddSuppliers(user, draft.shop.id))) throw new ForbiddenException('You may not add suppliers.');
    const existing = await this.prisma.supplier.findFirst({ where: { companyId: user.companyId!, isActive: true, supplierName: { equals: name, mode: 'insensitive' } }, select: { id: true } });
    if (existing) return { supplierId: existing.id, name, created: false };
    const made = (await this.suppliers.create(user, withRecordFields(draft.recordFields, 'suppliers', {
      supplierName: name.slice(0, 150),
      ...(draft.supplier.gstin ? { taxId: draft.supplier.gstin } : {}),
      ...(draft.supplier.phone ? { phone: draft.supplier.phone } : {}),
      idempotencyKey: key,
    }) as never)) as { id: string };
    return { supplierId: made.id, name, created: true };
  }

  private async ensureCustomer(user: RequestUser, draft: ReadingDraft): Promise<CreatedCustomer> {
    const party = draft.customer;
    const name = party?.name?.trim();
    if (!name) throw new Error('The draft has no customer');
    if (party!.id) return { customerId: party!.id, name, created: false };
    // Someone may have added them since the draft was made (or an earlier attempt did).
    const existing = await this.prisma.customer.findFirst({ where: { shopId: draft.shop.id, isActive: true, customerName: { equals: name, mode: 'insensitive' } }, select: { id: true } });
    if (existing) return { customerId: existing.id, name, created: false };
    const made = (await this.customers.create(user, withRecordFields(draft.recordFields, 'customers', {
      shopId: draft.shop.id,
      customerName: name,
      ...(party!.phone ? { phone: party!.phone } : {}),
      ...(party!.gstin ? { taxId: party!.gstin } : {}),
    }) as never)) as { id: string };
    return { customerId: made.id, name, created: true };
  }

  // ── Drafting ───────────────────────────────────────────────────────────────

  async draftFromTool(ctx: AgentToolContext, input: Record<string, unknown>, action: DraftAction): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) throw new Error('Drafting is only available in a chat conversation');
    const number = Number(input.reading);
    if (!Number.isInteger(number) || number < 1) throw new ToolRefusal('reading must be the number of a photo reading');
    const task = await this.createFromReading(ctx.user, ctx.companyId, ctx.conversationId, number, action, {
      supplier: typeof input.supplier === 'string' ? input.supplier : undefined,
      customer: typeof input.customer === 'string' ? input.customer : undefined,
      addNewProducts: input.add_new_products === true,
      shopId: typeof input.shop_id === 'string' ? input.shop_id : undefined,
      remarks: typeof input.remarks === 'string' ? input.remarks : undefined,
      priceIs: input.price_is === 'selling' || input.price_is === 'purchase' ? input.price_is : undefined,
      ...(Array.isArray(input.received) ? { received: input.received as Array<{ batch?: string; expiry?: string }> } : {}),
      ...(typeof input.reason === 'string' ? { choices: { reason: input.reason } } : {}),
    });
    const blockers = draftBlockers(task.payload as unknown as ReadingDraft);
    return {
      task_number: task.taskNumber,
      status: task.status,
      summary: task.summary,
      note: blockers.length
        ? 'Draft created but it cannot be approved yet. Ask the person ONE short question that covers everything listed under "Fix these", then use edit_draft with their answers.'
        : 'Draft created. The person must approve it, cancel it, or tell you what to change (use edit_draft for changes).',
    };
  }

  async createFromReading(
    user: RequestUser,
    companyId: string,
    conversationId: string,
    number: number,
    action: DraftAction,
    options: { supplier?: string; customer?: string; /** The customer is this record (checked by the caller): the draft says it is on file instead of "new". */ customerId?: string; addNewProducts?: boolean; shopId?: string; remarks?: string; paymentTerms?: string; priceIs?: 'selling' | 'purchase'; /** The batch and expiry given for goods received, by line. */ received?: Array<{ batch?: string; expiry?: string }>; /** What a live form already asked, so the chat does not ask it again: a goods issue's purpose, a supplier return's receipt and reason. */ choices?: { reason?: string; document?: string; documentLabel?: string } },
  ): Promise<AgentTaskWithSteps> {
    const reading = await this.store.findByNumber(companyId, number);
    // Only the person who sent the photo drafts from it.
    if (!reading || reading.userId !== user.id) throw new ToolRefusal(`There is no photo reading #${number} for this person`);
    if (!reading.matched.lines.length) throw new ToolRefusal(`Photo reading #${number} has no lines to draft from`);
    await this.modules.assertEnabled(companyId, user.shopId ?? null, MODULE_OF[action]);
    if (action === 'stocktake' && !user.permissions.includes('shop:write')) throw new ToolRefusal('This person may not count stock');
    const shop = await this.shopFor(user, options.shopId);
    const ids = reading.matched.lines.map((l) => l.match.productId).filter((id): id is string => Boolean(id));
    const found = ids.length ? await this.prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, purchasePrice: true, sellingPrice: true, uom: true } }) : [];
    const catalog = new Map(found.map((p) => [p.id, { purchasePrice: p.purchasePrice === null ? null : Number(p.purchasePrice), sellingPrice: p.sellingPrice == null ? null : Number(p.sellingPrice), uom: p.uom ?? null }]));
    if ((action === 'goods_issue' || action === 'gi_return') && !user.permissions.includes('goods_issue:create')) throw new ToolRefusal(action === 'gi_return' ? 'This person may not return stock to the warehouse' : 'This person may not issue stock');
    const asks: DraftAsk[] | undefined =
      action === 'goods_issue'
        ? [{ field: 'reason', label: 'Purpose', question: 'What is this goods issue for?', none: 'No purpose is available.', options: GOODS_ISSUE_TYPES.map((t) => ({ id: t, label: t })), chosen: GOODS_ISSUE_TYPES.find((t) => t === options.choices?.reason) ? { id: options.choices!.reason!, label: options.choices!.reason! } : null }]
        : action === 'stocktake'
        ? [{ field: 'approver', label: 'Approver', question: 'Who should approve this count?', none: 'No one else here can approve stock counts, so this cannot be sent for approval.', options: await this.countApprovers(companyId, user.id), chosen: null }]
        : action === 'supplier_return' && options.choices
        ? supplierReturnPresets(options.choices)
        : await this.warehouseAsks(user, action, options.shopId);
    const canCreateProducts = user.permissions.includes('product:write');
    const draft = buildReadingDraft({
      action,
      matched: reading.matched,
      readingNumber: reading.number,
      shop,
      today: businessToday(),
      catalog,
      canCreateProducts,
      addNewProducts: options.addNewProducts,
      supplierName: options.supplier ?? null,
      customerName: options.customer ?? null,
      asks,
      remarks: options.remarks ?? null,
      paymentTerms: options.paymentTerms ?? null,
      priceIs: options.priceIs,
    });
    // Taken for someone on file under another spelling: said on the draft, so a wrong one is seen.
    const wrote = reading.matched.party?.name?.trim();
    const other = (name: string | null | undefined) => (wrote && name && normalizeName(wrote) !== normalizeName(name) ? { said: wrote.slice(0, 60) } : {});
    if (draft.supplier.id && !options.supplier) Object.assign(draft.supplier, other(draft.supplier.name));
    if (draft.customer?.id && !options.customer) Object.assign(draft.customer, other(draft.customer.name));
    if (options.customerId && draft.customer) draft.customer = { ...draft.customer, id: options.customerId };
    if (reading.imageCount === 0) draft.typed = true;
    if (action === 'add_products' && !canCreateProducts) throw new ToolRefusal('This person may not add products');
    const writes = user.permissions.includes('shop:write') || (action === 'supplier_bill' && user.permissions.includes('billing:write'));
    if ((isCustomerDoc(action) || isSupplierDoc(action)) && !writes) throw new ToolRefusal('This person may not make sales documents');
    if ((action === 'opening_stock' || action === 'price_change') && !canCreateProducts) throw new ToolRefusal('This person may not change products');
    for (const line of draft.lines) Object.assign(line, options.received?.[line.index - 1]);
    await this.settle(draft);
    await this.annotate(draft);
    await this.annotateSupplier(user, draft);
    await this.documents.annotate(user, draft);
    return this.tasks.createDraft({
      companyId,
      conversationId,
      requestedById: user.id,
      originTurnId: reading.turnId ?? undefined,
      originReadingId: reading.id,
      type: DRAFT_KINDS[action].type,
      payload: draft as unknown as Record<string, unknown>,
      summary: draftSummary(draft),
      steps: DRAFT_KINDS[action].steps,
      expiresAt: new Date(Date.now() + this.draftTtlHours() * 3_600_000),
    });
  }

  /** New products and orders from a list: which warehouse, when the person has no home one and several to choose from. */
  private async warehouseAsks(user: RequestUser, action: DraftAction, requested?: string): Promise<DraftAsk[] | undefined> {
    if ((action !== 'add_products' && action !== 'purchase_order') || requested?.trim() || user.shopId) return undefined;
    const ids = accessibleShopIds(user);
    if (ids.length < 2) return undefined;
    const shops = await this.prisma.shop.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true, shopName: true }, orderBy: { shopName: 'asc' } });
    if (shops.length < 2) return undefined;
    return [{ field: 'warehouse', label: 'Warehouse', question: 'Which warehouse?', none: '', options: shops.map((s) => ({ id: s.id, label: s.shopName })), chosen: null }];
  }

  private async shopFor(user: RequestUser, requested?: string): Promise<{ id: string; number: string; name: string }> {
    const id = requested?.trim() || user.shopId || accessibleShopIds(user)[0];
    if (!id) throw new ToolRefusal('No warehouse/shop is accessible for this account');
    const shop = await this.prisma.shop.findFirst({ where: { id }, select: { id: true, shopNumber: true, shopName: true } });
    if (!shop) throw new ToolRefusal('That warehouse was not found');
    return { id: shop.id, number: shop.shopNumber, name: shop.shopName };
  }

  // ── Editing ────────────────────────────────────────────────────────────────

  private async editFromTool(ctx: AgentToolContext, input: Record<string, unknown>): Promise<unknown> {
    if (!ctx.conversationId) throw new Error('Editing is only available in a chat conversation');
    const task = await this.tasks.findPending(ctx.conversationId);
    if (!task || !isReadingDraft(task.payload)) throw new ToolRefusal('There is no draft from a photo reading waiting for approval in this chat');
    try {
      const out = await this.edit(ctx.user, task, parseDraftEdits(input.edits));
      return { task_number: task.taskNumber, summary: out.summary, note: out.blockers.length ? 'Still cannot be approved: ask the person about what is listed under "Fix these".' : 'Updated. The person can approve it now.' };
    } catch (err) {
      if (err instanceof DraftEditError) return { error: err.message };
      throw err;
    }
  }

  /**
   * Applies edits to a waiting draft (the person's own draft only: callers pass the task they already checked).
   * `expectedVersion` is the version the person was looking at; a draft changed since then is refused, not overwritten.
   */
  async edit(user: RequestUser, task: Pick<AgentTask, 'id' | 'payload' | 'status' | 'taskNumber'>, edits: DraftEdit[], expectedVersion?: number): Promise<{ draft: ReadingDraft; summary: string; blockers: ReturnType<typeof draftBlockers>; view: DraftView }> {
    if (!isReadingDraft(task.payload)) throw new BadRequestException({ code: 'NOT_A_LIST_DRAFT', message: 'This draft has no list to edit.' });
    const draft = task.payload;
    if (expectedVersion !== undefined && expectedVersion !== draft.version) throw this.changed();
    if (edits.some((e) => e.op === 'make_new' || e.op === 'add_new_products') && !user.permissions.includes('product:write')) {
      throw new ForbiddenException({ code: 'PRODUCT_WRITE_REQUIRED', message: 'You may not add new products.' });
    }
    const next = applyDraftEdits(draft, edits, businessToday());
    await this.settle(next);
    // A goods issue and a stock return are checked again after every change: what is posted is worked out from these.
    if (edits.some((e) => e.op === 'use_product') || next.action === 'goods_issue' || next.action === 'gi_return') await this.annotate(next);
    await this.annotateSupplier(user, next);
    // What can be chosen depends on the party and the lines, which may just have changed.
    await this.documents.annotate(user, next);
    const summary = draftSummary(next);
    const ok = await this.tasks.updateDraft(task.id, draft.version, next as unknown as Record<string, unknown>, summary);
    if (!ok) throw this.changed();
    return { draft: next, summary, blockers: draftBlockers(next), view: draftView(next) };
  }

  private changed(): ConflictException {
    return new ConflictException({ code: 'DRAFT_CHANGED', message: 'This list was changed or decided in the meantime. Reload it and try again.' });
  }

  // ── Running ────────────────────────────────────────────────────────────────

  private async createProducts(user: RequestUser, draft: ReadingDraft): Promise<CreatedProducts> {
    const lines = activeLines(draft).filter((l) => l.isNew);
    if (!lines.length) return { created: [] };
    const storageLocationCode = draft.asks?.find((a) => a.field === 'location')?.chosen?.id;
    const rows = lines.map((l) => ({
      ...(storageLocationCode ? { storageLocationCode } : {}),
      description: l.name,
      category: 'General',
      uom: (l.unit ?? 'pcs').trim().toLowerCase() || 'pcs',
      purchasePrice: l.rate ?? 0,
      // A new product on a sale: what the customer pays is its price.
      sellingPrice: l.sellingPrice ?? (isSale(draft.action) ? (l.rate ?? 0) : 0),
      openingStock: draft.action === 'add_products' && draft.openingStock ? (l.quantity ?? 0) : 0,
      minStockLevel: 0,
      shopNumber: draft.shop.number,
      ...draft.recordFields?.products?.values,
      ...draft.recordFields?.products?.lines?.[l.index],
    }));
    // All or nothing: a list of products is never half added.
    const own = draft.recordFields?.products?.customFields;
    const result = await this.products.bulkUpsert(user, { rows } as unknown as BulkProductUpsertDto, { atomic: true, ...(own ? { newCustomFields: own } : {}) });
    const created = result.results.map((r, i) => ({ index: lines[i]!.index, productId: r.productId ?? '', productCode: r.productCode }));
    return { created };
  }

  private async createPurchaseOrder(user: RequestUser, draft: ReadingDraft, task: AgentTask, order: number, made: CreatedProducts | undefined, supplier: CreatedSupplier | undefined) {
    await this.subscriptions.assertTrialDocumentCap(user.companyId, 'purchase_orders');
    const newIds = new Map((made?.created ?? []).map((c) => [c.index, c.productId]));
    const items = activeLines(draft).map((l) => {
      const productId = l.productId ?? newIds.get(l.index) ?? null;
      if (!productId) throw new ToolRefusal(`Line ${l.index} (${l.name}) has no product`);
      if (l.quantity === null || l.rate === null) throw new ToolRefusal(`Line ${l.index} (${l.name}) has no ${l.quantity === null ? 'quantity' : 'rate'}`);
      return { productId, orderQty: l.quantity, rate: l.rate, ...(l.stock ? { uom: l.unit! } : {}) };
    });
    if (!items.length) throw new NotFoundException('There are no lines to order');
    const supplierId = supplier?.supplierId ?? draft.supplier.id ?? undefined;
    const { remarks, descriptions } = await this.purchaseOrderDocument(user, draft, items, supplierId);
    return this.purchaseOrders.create(user, withRecordFields(draft.recordFields, 'purchase-orders', {
      shopId: draft.shop.id,
      poDate: draft.poDate,
      supplier: draft.supplier.name ?? '',
      ...(supplierId ? { supplierId } : {}),
      // The same document the web writes: payment terms, ship-to and each line's GST (no GST is charged without it).
      ...(remarks ? { remarks } : {}),
      items: items.map((item) => ({ ...item, ...(descriptions.get(item.productId) ?? {}) })),
      // Deterministic per step: a retry after a failure returns the order already made instead of a second one.
      idempotencyKey: `agent-task:${task.id}:${order}`,
    }) as never);
  }

  /**
   * What the web form gives an order that a typed list or a photo does not: the payment terms (the supplier's, else
   * Net 30), the plant as ship-to, who asked, and each line's GST from its product (the HSN code's rate first, none for
   * a non-taxable product), with MRP pricing as the company has it. Stored in the remarks the way the web stores it.
   */
  private async purchaseOrderDocument(user: RequestUser, draft: ReadingDraft, items: Array<{ productId: string }>, supplierId: string | undefined) {
    const companyId = user.companyId!;
    const productIds = items.map((i) => i.productId);
    const [products, plant, supplierRow, person, hsnRates, pricesIncludeTax] = await Promise.all([
      this.prisma.product.findMany({ where: { id: { in: productIds }, companyId }, select: { id: true, description: true, category: true, hsnCode: true, gstRate: true, taxPreference: true } }),
      this.prisma.shop.findFirst({ where: { id: draft.shop.id }, select: { shopName: true, address: true, contactPerson: true, mobile: true, email: true } }),
      supplierId ? this.prisma.supplier.findFirst({ where: { id: supplierId, companyId }, select: { paymentTerms: true } }) : Promise.resolve(null),
      this.prisma.user.findUnique({ where: { id: user.id }, select: { name: true } }),
      loadHsnRates(this.prisma, companyId),
      companyPricesIncludeTax(this.prisma, companyId),
    ]);
    const byId = new Map(products.map((p) => [p.id, p]));
    const document = purchaseOrderDocument({
      lines: items.map((item) => {
        const product = byId.get(item.productId);
        const rate = product ? Number(itemTaxFor(hsnRates, { hsnCode: product.hsnCode, productRate: product.gstRate }).gstRate) : 0;
        return { productId: item.productId, taxPercent: product ? poLineTaxPercent(product, rate) : 0 };
      }),
      // What the person chose on the form; else the supplier's own terms when the order form offers them, else Net 30.
      paymentTerms: poPaymentTerms(draft.paymentTerms || supplierRow?.paymentTerms),
      requisitioner: person?.name,
      plant,
      pricesIncludeTax,
    });
    const descriptions = new Map(products.map((p) => [p.id, { lineDescription: p.description, lineCategory: p.category }]));
    return { remarks: purchaseOrderRemarks(draft.remarks, document), descriptions };
  }
}

function approverOf(draft: ReadingDraft): { id: string; label: string } {
  const chosen = draft.asks?.find((a) => a.field === 'approver')?.chosen;
  if (!chosen) throw new ToolRefusal('The count has no approver chosen');
  return chosen;
}

function saleItems(draft: ReadingDraft, made: CreatedProducts | undefined) {
  const newIds = new Map((made?.created ?? []).map((c) => [c.index, c.productId]));
  const items = activeLines(draft).map((l) => {
    const productId = l.productId ?? newIds.get(l.index);
    if (!productId || l.quantity === null || l.rate === null) throw new ToolRefusal(`Line ${l.index} (${l.name}) is not complete`);
    return { productId, quantity: l.quantity, unitPrice: l.rate, ...(l.stock ? { uom: l.unit! } : {}) };
  });
  if (!items.length) throw new NotFoundException('There are no lines to sell');
  return items;
}

function blockersOf(payload: Record<string, unknown>): string[] {
  return isReadingDraft(payload) ? draftBlockers(payload).map((b) => b.text) : [];
}
