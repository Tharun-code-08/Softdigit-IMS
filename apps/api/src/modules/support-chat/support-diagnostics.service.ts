import { Injectable, Logger } from '@nestjs/common';
import type { SupportConversation } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { AiToolDef, AiToolResult } from '../agent-platform/ai/provider/ai-provider.interface';
import { clip, exactMatch, integrationRow, ledgerRow, lineOf, memberRow, normalizeDocNo, shopRow, stockRow, toNum } from './support-diagnostics';

export const TOOL_CLIP = 300;

export const DIAGNOSTIC_TOOLS: AiToolDef[] = [
  {
    name: 'lookup_order',
    description: "Look up one purchase or sales order by number in the customer's company. Read-only. Returns its status, dates, totals and lines.",
    inputSchema: { type: 'object', properties: { number: { type: 'string', description: "The order number, as the customer wrote it (e.g. 'PO-1024')" } }, required: ['number'] },
  },
  {
    name: 'lookup_invoice',
    description: "Look up one sales invoice by number in the customer's company. Read-only. Returns its status, totals, GST split, paid and open balance.",
    inputSchema: { type: 'object', properties: { number: { type: 'string', description: 'The invoice number' } }, required: ['number'] },
  },
  {
    name: 'lookup_goods_receipt',
    description: "Look up one goods receipt by number in the customer's company. Read-only. Returns whether it is still a draft or was posted (only posted receipts move stock).",
    inputSchema: { type: 'object', properties: { number: { type: 'string', description: 'The goods receipt number' } }, required: ['number'] },
  },
  {
    name: 'lookup_product',
    description: "Look up one product by code (SKU) in the customer's company. Read-only. Returns its prices, GST rate, units and which shops it is assigned to.",
    inputSchema: { type: 'object', properties: { code: { type: 'string', description: "The product code (SKU)" } }, required: ['code'] },
  },
  {
    name: 'stock_level',
    description: "Current stock of one product by code, per shop in the customer's company: on hand, reserved and available. Read-only.",
    inputSchema: { type: 'object', properties: { code: { type: 'string', description: 'The product code (SKU)' }, shop: { type: 'string', description: 'Restrict to one shop by name, when the customer said which' } }, required: ['code'] },
  },
  {
    name: 'stock_movement_history',
    description: "Recent stock-ledger movements for one product by code (receipts, issues, adjustments), newest first. Read-only. Use to explain why a quantity looks wrong.",
    inputSchema: { type: 'object', properties: { code: { type: 'string', description: 'The product code (SKU)' }, shop: { type: 'string', description: 'Restrict to one shop by name, when the customer said which' } }, required: ['code'] },
  },
  {
    name: 'list_shops',
    description: "The customer's company's shops by name. Read-only. Use before a stock question whose shop is unclear.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'lookup_user_permissions',
    description: "What a person in the customer's company can do: their role, status, home shop and per-shop access. Read-only. Email is matched only among this company's members.",
    inputSchema: { type: 'object', properties: { email: { type: 'string', description: "The person's email; omit for the customer you are speaking with" } } },
  },
  {
    name: 'lookup_integration_status',
    description: "The customer's company's integrations (connections and their syncs) and when each last succeeded or failed. Read-only.",
    inputSchema: { type: 'object', properties: {} },
  },
];

const TAKE = 10;
const HISTORY_TAKE = 10;

/**
 * The support bot's read-only diagnostics. Every query is scoped to the conversation's company first: the transactional
 * tables (orders, receipts, stock, invoices) are keyed by shop, so the company's shops are resolved once per call and
 * every lookup filters by them. They never take a database id from the model — identifiers arrive as document numbers,
 * codes or emails, and the scoping stays server-side. No tool writes anything.
 */
@Injectable()
export class SupportDiagnosticsService {
  private readonly logger = new Logger(SupportDiagnosticsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async run(conv: SupportConversation, name: string, input: Record<string, unknown>): Promise<AiToolResult> {
    try {
      return { content: await this.runChecked(conv, name, input) };
    } catch (err) {
      // A failed diagnostic is not a dead end: the model is told plainly, so it can ask the customer or escalate.
      this.logger.warn(`Support diagnostics ${name} failed for conversation ${conv.id}: ${err instanceof Error ? err.message : String(err)}`);
      return { content: `The lookup could not be completed (${err instanceof Error ? err.name : 'unknown'}). Say so and ask the customer, or escalate.`, isError: true };
    }
  }

  private async runChecked(conv: SupportConversation, name: string, input: Record<string, unknown>): Promise<string> {
    const shopIds = await this.companyShopIds(conv.companyId);
    switch (name) {
      case 'list_shops':
        return this.listShops(conv.companyId);
      case 'lookup_order':
        return this.order(conv.companyId, shopIds, String(input.number ?? ''));
      case 'lookup_invoice':
        return this.invoice(shopIds, String(input.number ?? ''));
      case 'lookup_goods_receipt':
        return this.goodsReceipt(shopIds, String(input.number ?? ''));
      case 'lookup_product':
        return this.product(conv.companyId, String(input.code ?? ''));
      case 'stock_level':
        return this.stockLevel(conv.companyId, shopIds, String(input.code ?? ''), String(input.shop ?? ''));
      case 'stock_movement_history':
        return this.movements(conv.companyId, shopIds, String(input.code ?? ''), String(input.shop ?? ''));
      case 'lookup_user_permissions':
        return this.permissions(conv.companyId, conv.userId, String(input.email ?? ''));
      case 'lookup_integration_status':
        return this.integrations(conv.companyId);
      default:
        // Only the tools registered in TOOLS reach here; anything else is refused.
        return `Unknown diagnostic: ${clip(name, 40)}`;
    }
  }

  private async companyShopIds(companyId: string): Promise<string[]> {
    const shops = await this.prisma.shop.findMany({ where: { companyId }, select: { id: true } });
    return shops.map((shop) => shop.id);
  }

  private json(value: unknown): string {
    return JSON.stringify(value);
  }

  private async listShops(companyId: string): Promise<string> {
    const shops = await this.prisma.shop.findMany({ where: { companyId }, orderBy: { shopName: 'asc' }, select: { shopName: true, isActive: true } });
    return this.json({ shops: shops.map(shopRow) });
  }

  /** A purchase order or a sales order, matched by number across the company's shops: exact first, then close names. */
  private async order(companyId: string, shopIds: string[], numberRaw: string): Promise<string> {
    const wanted = normalizeDocNo(numberRaw);
    if (!wanted) return 'No order number was given. Ask the customer for it.';
    const po = await this.prisma.purchaseOrderHeader.findMany({
      where: { shopId: { in: shopIds }, poNumber: wanted === numberRaw.trim().replace(/\s+/g, '') ? { equals: numberRaw.trim() } : { equals: wanted, mode: 'insensitive' } },
      include: { shop: { select: { shopName: true } }, items: { include: { product: { select: { productCode: true, description: true } } } }, goodsReceipts: { select: { grNumber: true, status: true, postedAt: true }, orderBy: { grDate: 'desc' }, take: 3 } },
      take: 3,
    });
    if (po.length === 0) {
      const close = await this.prisma.purchaseOrderHeader.findMany({
        where: { shopId: { in: shopIds }, poNumber: { contains: wanted, mode: 'insensitive' } },
        select: { poNumber: true },
        take: 5,
      });
      if (close.length > 0) return this.notFound('purchase order', numberRaw, close.map((row) => row.poNumber));
      return this.orderSales(companyId, shopIds, numberRaw, wanted);
    }
    const purchase = exactMatch(po, 'poNumber', wanted)[0] ?? po[0];
    return this.json({
      kind: 'purchase_order',
      document: {
        identifier: purchase.poNumber,
        status: purchase.status,
        date: purchase.poDate.toISOString().slice(0, 10),
        shopName: purchase.shop.shopName,
        supplier: clip(purchase.supplier, 60),
        remarks: purchase.remarks ? clip(purchase.remarks, TOOL_CLIP) : null,
        total: toNum(purchase.totalValue),
        taxTotal: toNum(purchase.taxAmount),
        lineCount: purchase.items.length,
        lines: purchase.items.slice(0, TAKE).map(lineOf),
        goodsReceipts: purchase.goodsReceipts.map((gr) => ({ number: gr.grNumber, status: gr.status, postedAt: gr.postedAt ? gr.postedAt.toISOString() : null })),
      },
    });
  }

  /** The sales side of `lookup_order`: same shape, when the number is not a purchase order. */
  private async orderSales(companyId: string, shopIds: string[], numberRaw: string, wanted: string): Promise<string> {
    const so = await this.prisma.salesOrderHeader.findMany({
      where: { shopId: { in: shopIds }, soNumber: { equals: numberRaw.trim(), mode: 'insensitive' } },
      include: { shop: { select: { shopName: true } }, customer: { select: { customerName: true } }, items: { include: { product: { select: { productCode: true, description: true } } } }, invoices: { select: { invoiceNumber: true, status: true }, take: 3 } },
      take: 3,
    });
    if (so.length === 0) {
      const close = await this.prisma.salesOrderHeader.findMany({
        where: { shopId: { in: shopIds }, soNumber: { contains: wanted, mode: 'insensitive' } },
        select: { soNumber: true },
        take: 5,
      });
      return this.notFound('order', numberRaw, close.map((row) => row.soNumber));
    }
    const sales = so[0];
    return this.json({
      kind: 'sales_order',
      document: {
        identifier: sales.soNumber,
        status: sales.status,
        fulfillment: sales.fulfillmentStatus,
        date: sales.orderDate.toISOString().slice(0, 10),
        expected: sales.expectedDate ? sales.expectedDate.toISOString().slice(0, 10) : null,
        shopName: sales.shop.shopName,
        customer: clip(sales.customer.customerName, 60),
        total: toNum(sales.totalValue),
        taxTotal: toNum(sales.taxAmount),
        lineCount: sales.items.length,
        lines: sales.items.slice(0, TAKE).map(lineOf),
        invoices: sales.invoices,
      },
    });
  }

  private async invoice(shopIds: string[], numberRaw: string): Promise<string> {
    const wanted = normalizeDocNo(numberRaw);
    if (!wanted) return 'No invoice number was given. Ask the customer for it.';
    const invoices = await this.prisma.invoiceHeader.findMany({
      where: { shopId: { in: shopIds }, OR: [{ invoiceNumber: { equals: numberRaw.trim(), mode: 'insensitive' } }, { invoiceNumber: { contains: wanted, mode: 'insensitive' } }] },
      include: { shop: { select: { shopName: true } }, customer: { select: { customerName: true } }, items: { include: { product: { select: { productCode: true, description: true } } } } },
      take: 3,
    });
    const found = exactMatch(invoices, 'invoiceNumber', wanted)[0];
    if (!found) {
      const close = invoices.length > 0 ? invoices.map((row) => row.invoiceNumber) : undefined;
      return this.notFound('invoice', numberRaw, close);
    }
    const total = toNum(found.totalValue) ?? 0;
    const paid = toNum(found.paidValue) ?? 0;
    const credited = toNum(found.creditedValue) ?? 0;
    return this.json({
      kind: 'invoice',
      document: {
        identifier: found.invoiceNumber,
        status: found.status,
        kind: found.kind,
        date: found.invoiceDate.toISOString().slice(0, 10),
        dueDate: found.dueDate ? found.dueDate.toISOString().slice(0, 10) : null,
        shopName: found.shop.shopName,
        customer: clip(found.customer.customerName, 60),
        total,
        taxTotal: toNum(found.taxAmount),
        cgst: toNum(found.totalCgst),
        sgst: toNum(found.totalSgst),
        igst: toNum(found.totalIgst),
        paid,
        credited,
        balance: Math.round(parseFloat(String(total - paid - credited)) * 100) / 100,
        voidedAt: found.voidedAt ? found.voidedAt.toISOString() : null,
        voidReason: found.voidReason ? clip(found.voidReason, 200) : null,
        lineCount: found.items.length,
        lines: found.items.slice(0, TAKE).map(lineOf),
      },
    });
  }

  private async goodsReceipt(shopIds: string[], numberRaw: string): Promise<string> {
    const wanted = normalizeDocNo(numberRaw);
    if (!wanted) return 'No goods receipt number was given. Ask the customer for it.';
    // Draft or posted is the answer to "my GR did not move stock": a draft never touches the stock ledger.
    const receipts = await this.prisma.goodsReceiptHeader.findMany({
      where: { shopId: { in: shopIds }, OR: [{ grNumber: { equals: numberRaw.trim(), mode: 'insensitive' } }, { grNumber: { contains: wanted, mode: 'insensitive' } }] },
      include: { shop: { select: { shopName: true } }, items: { select: { productId: true, quantity: true, uom: true } } },
      take: 3,
    });
    const found = exactMatch(receipts, 'grNumber', wanted)[0];
    if (!found) {
      const close = receipts.length > 0 ? receipts.map((row) => row.grNumber) : undefined;
      return this.notFound('goods receipt', numberRaw, close);
    }
    return this.json({
      kind: 'goods_receipt',
      document: {
        identifier: found.grNumber,
        status: found.status,
        postedAt: found.postedAt ? found.postedAt.toISOString() : null,
        date: found.grDate.toISOString().slice(0, 10),
        shopName: found.shop.shopName,
        supplier: clip(found.supplierName, 60),
        linkedPurchaseOrder: found.purchaseOrderId ?? null,
        lineCount: found.items.length,
      },
      note: found.status === 'POSTED' ? 'Posted: the stock ledger has its movements.' : 'Not posted yet: this receipt has not moved any stock.',
    });
  }

  private async product(companyId: string, codeRaw: string): Promise<string> {
    const code = clip(codeRaw, 60).trim();
    if (!code) return 'No product code was given. Ask the customer for it.';
    const upper = code.toUpperCase();
    const products = await this.prisma.product.findMany({
      where: { companyId, OR: [{ productCode: upper }, { productCode: { contains: upper } }, { description: { contains: code } }] },
      include: { plants: { include: { shop: { select: { shopName: true, isActive: true } } } } },
      take: 3,
    });
    if (products.length === 0) return this.notFound('product', codeRaw);
    // Exact code beats partial matches; more than one good match is said plainly, the customer decides.
    const best = products.find((p) => p.productCode.toUpperCase() === upper) ?? products[0];
    return this.json({
      kind: 'product',
      document: {
        code: best.productCode,
        description: clip(best.description, 80),
        uom: best.uom,
        category: best.category,
        hsnCode: best.hsnCode,
        gstRate: toNum(best.gstRate),
        sellingPrice: toNum(best.sellingPrice),
        purchasePrice: toNum(best.purchasePrice),
        isActive: best.isActive,
        isSerialised: best.isSerialised,
        plants: best.plants.map((plant) => ({ shop: shopRow(plant.shop) })),
        otherMatches: products.filter((p) => p.id !== best.id).map((p) => ({ code: p.productCode, description: clip(p.description, 60) })),
      },
    });
  }

  /** The product first (scoped to the company), then its balances: the ledger is only ever read per shop. */
  private async productForStock(companyId: string, codeRaw: string) {
    const code = clip(codeRaw, 60).trim();
    if (!code) return null;
    const upper = code.toUpperCase();
    const found = await this.prisma.product.findFirst({ where: { companyId, OR: [{ productCode: upper }, { productCode: { contains: upper } }] }, select: { id: true, productCode: true, description: true, uom: true } });
    return found;
  }

  /** A shop-name filter resolved against the company's own shops only (a shared shopName space would otherwise leak). */
  private async shopFilter(companyId: string, shopRaw: string, shopIds: string[]): Promise<string[]> {
    const wanted = clip(shopRaw, 60).trim().toUpperCase();
    if (!wanted) return shopIds;
    const shops = await this.prisma.shop.findMany({ where: { companyId, isActive: true }, select: { id: true, shopName: true } });
    const matching = shops.filter((shop) => shop.shopName.toUpperCase().includes(wanted)).map((shop) => shop.id);
    // An unmatched name is said plainly by the caller (no shops in scope), never silently widened.
    return matching;
  }

  private async stockLevel(companyId: string, shopIds: string[], codeRaw: string, shopRaw: string): Promise<string> {
    const product = await this.productForStock(companyId, codeRaw);
    if (!product) return this.notFound('product', codeRaw);
    const only = await this.shopFilter(companyId, shopRaw, shopIds);
    if (only.length === 0) return `No shop in this company matches "${clip(shopRaw, 60)}".`;
    const summaries = await this.prisma.stockSummary.findMany({
      where: { shopId: { in: only }, productId: product.id },
      include: { shop: { select: { shopName: true } } },
      orderBy: { shopId: 'asc' },
    });
    return this.json({
      kind: 'stock_level',
      product: { code: product.productCode, description: clip(product.description, 60), uom: product.uom },
      byShop: summaries.map(stockRow),
    });
  }

  private async movements(companyId: string, shopIds: string[], codeRaw: string, shopRaw: string): Promise<string> {
    // The movement history is read per shop and product: the ledger has no company column, so the scoping is the shops.
    const product = await this.productForStock(companyId, codeRaw);
    if (!product) return this.notFound('product', codeRaw);
    const only = await this.shopFilter(companyId, shopRaw, shopIds);
    if (only.length === 0) return `No shop in this company matches "${clip(shopRaw, 60)}".`;
    const rows = await this.prisma.stockLedger.findMany({
      where: { shopId: { in: only }, productId: product.id },
      include: { shop: { select: { shopName: true } } },
      orderBy: [{ createdAt: 'desc' }],
      take: HISTORY_TAKE,
    });
    return this.json({
      kind: 'stock_movements',
      product: { code: product.productCode, description: clip(product.description, 60), uom: product.uom },
      movements: rows.map(ledgerRow),
      note: 'Newest first. The balance column is the running quantity the ledger tracks.',
    });
  }

  private async permissions(companyId: string, conversationUserId: string, emailRaw: string): Promise<string> {
    const email = clip(emailRaw, 254).trim().toLowerCase();
    const memberships = await this.prisma.companyMembership.findMany({
      where: { companyId, status: { not: 'REMOVED' }, user: email ? { email: { equals: email, mode: 'insensitive' } } : { id: conversationUserId } },
      include: { role: { select: { name: true, permissions: true } }, defaultShop: { select: { shopName: true } }, user: { select: { name: true, email: true } } },
    });
    if (memberships.length === 0) return this.json({ found: false, note: email ? `No active member of this company has that email.` : 'The customer has no membership in this company.' });
    const access = await this.prisma.userShopAccess.findMany({
      where: { companyId, userId: { in: memberships.map((m) => m.userId) } },
      include: { shop: { select: { shopName: true } }, role: { select: { name: true } } },
    });
    return this.json({
      found: true,
      members: memberships.map((membership) =>
        memberRow({
          role: membership.role,
          status: membership.status,
          defaultShop: membership.defaultShop,
          shopAccess: access.filter((a) => a.userId === membership.userId),
        }),
      ),
    });
  }

  private async integrations(companyId: string): Promise<string> {
    // Connections fail closed at the vault: a tenant's rows are fine to describe, their secrets are never read.
    const connections = await this.prisma.integrationConnection.findMany({
      where: { companyId },
      include: { syncs: { select: { name: true, entity: true, enabled: true, lastRunAt: true, lastDetail: true } } },
      orderBy: { name: 'asc' },
    });
    if (connections.length === 0) return this.json({ connections: [], note: 'This company has no integrations configured.' });
    return this.json({ connections: connections.map(integrationRow) });
  }

  /** A miss is not an error: the model is told to say so or ask, never to guess. Close candidates are named for it. */
  private notFound(kind: string, what: string, closeMatches?: string[]): string {
    return this.json({ found: false, kind, asked: clip(what, 60), closeMatches: closeMatches ?? [], note: 'Say so plainly; do not guess and do not invent. When close matches exist, ask which one the customer means.' });
  }
}
