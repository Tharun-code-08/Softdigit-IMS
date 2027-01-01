import { Injectable } from '@nestjs/common';
import { InvoiceStatus, WhatsAppIntakeDocType } from '@prisma/client';
import { isValidGstin } from '../../common/utils/gstin';
import { invoiceOpenBalance } from '../../common/utils/invoice-balance';
import { PrismaService } from '../../prisma/prisma.service';
import { supplierInvoiceKey } from '../supplier-bills/supplier-bill-lines';
import { UNIT_FACTS, inStockUnit, unitQuestion } from '../units/stock-unit';
import { AUTO_MATCH, SUGGEST_MATCH } from './intake.constants';
import { billTotals, checkPaymentReceipt, checkPurchaseBill, checkVisitingCard, close, hasErrors, lineBase, rupees, type IntakeIssue } from './intake-checks';
import { matchParty, matchProduct, type PartyMatch, type ProductMatch } from '../../common/matching/name-matching';
import type { ExtractedData, PaymentReceiptData, PurchaseBillData, VisitingCardData } from './intake.schemas';

/** Choices a person made in the Inbox; they win over what matching found. */
export type ManualChoices = {
  supplierId?: string | null;
  /** By line index: the product for that line. */
  lineProducts?: Array<string | null>;
  storageLocationId?: string | null;
  customerId?: string | null;
  invoiceId?: string | null;
  /** The supplier on the bill is a new one, even though another looks alike. */
  newSupplier?: boolean;
  /** By line index: add the product with the bill. */
  newProducts?: boolean[];
  /** By line index: how many of the product's own unit are in one of the bill's (12 in a box). */
  linePacks?: Array<number | null>;
  /** The person said to record the bill without a number, or as its lines add up. */
  noInvoiceNumber?: boolean;
  acceptTotals?: boolean;
  /** Visiting card: create a new customer even though one looks alike. */
  createNew?: boolean;
};

export type PurchaseBillMatches = {
  kind: 'PURCHASE_BILL';
  shopId: string | null;
  supplier: PartyMatch & { createName: string | null };
  lines: Array<ProductMatch & { uom: string | null; gstRate: number | null; /** Added as a new product when the bill is applied. */ createProduct?: boolean; /** What the bill's quantity is multiplied by to be in `uom` (grams of a product kept in kilos), and the line in the stock unit. */ factor?: number; stockQuantity?: number; /** The bill's unit is not one the product is known in. */ unitAsk?: { ask: 'pack' | 'quantity'; written: string; unit: string } }>;
  storageLocationId: string | null;
  totals: { subtotal: number; tax: number; total: number };
};
export type PaymentMatches = {
  kind: 'PAYMENT_RECEIPT';
  shopId: string | null;
  customer: PartyMatch;
  invoice: { id: string; number: string; openBalance: number } | null;
  invoiceSuggestions: Array<{ id: string; number: string; openBalance: number }>;
};
export type CardMatches = { kind: 'VISITING_CARD'; shopId: string | null; existing: PartyMatch };
export type IntakeMatches = (PurchaseBillMatches | PaymentMatches | CardMatches) & { manual?: ManualChoices };

export type Evaluation = { matches: IntakeMatches; issues: IntakeIssue[]; confidence: number; summary: string };

type Context = { companyId: string; shopId: string | null; senderCustomerId: string | null; today?: Date };

/** "10", or "2 Box = 24 pcs" where the stock goes up by another figure than the bill shows. */
const amountText = (line: { quantity: number | null; unit?: string | null }, match: PurchaseBillMatches['lines'][number]): string =>
  match.stockQuantity !== undefined && match.stockQuantity !== line.quantity ? `${line.quantity} ${line.unit ?? ''} = ${match.stockQuantity}` : `${line.quantity}`;

/**
 * Matches what was read to this workspace's records and checks it: totals and tax, duplicates, open balances,
 * unmatched items. The result says what applying would do, how sure the engine is, and what a person must look at.
 */
@Injectable()
export class IntakeEvaluateService {
  constructor(private readonly prisma: PrismaService) {}

  async evaluate(type: WhatsAppIntakeDocType, data: ExtractedData, ctx: Context, manual: ManualChoices = {}): Promise<Evaluation> {
    let result: Evaluation;
    if (type === WhatsAppIntakeDocType.PURCHASE_BILL) result = await this.purchaseBill(data as PurchaseBillData, ctx, manual);
    else if (type === WhatsAppIntakeDocType.PAYMENT_RECEIPT) result = await this.payment(data as PaymentReceiptData, ctx, manual);
    else if (type === WhatsAppIntakeDocType.VISITING_CARD) result = await this.card(data as VisitingCardData, ctx, manual);
    else throw new Error(`${type} cannot be applied yet`);
    if (Object.keys(manual).length) result.matches.manual = manual;
    return result;
  }

  private async purchaseBill(data: PurchaseBillData, ctx: Context, manual: ManualChoices): Promise<Evaluation> {
    const issues = checkPurchaseBill(data, ctx.today);
    const [products, aliases, suppliers] = await Promise.all([
      this.prisma.product.findMany({
        where: { companyId: ctx.companyId, isActive: true, isTemplate: false },
        select: { id: true, productCode: true, description: true, ...UNIT_FACTS, gstRate: true, expiryTracking: true, barcodes: { select: { barcode: true } } },
        take: 20_000,
      }),
      this.prisma.whatsAppIntakeProductAlias.findMany({ where: { companyId: ctx.companyId }, select: { supplierKey: true, aliasKey: true, productId: true } }),
      this.prisma.supplier.findMany({ where: { companyId: ctx.companyId, isActive: true }, select: { id: true, supplierName: true, taxId: true, phone: true } }),
    ]);
    const candidates = products.map((p) => ({ ...p, gstRate: Number(p.gstRate), barcodes: p.barcodes.map((b) => b.barcode) }));
    const needsExpiry = new Set(products.filter((p) => p.expiryTracking === 'MANDATORY').map((p) => p.id));
    settle(issues, manual);

    let supplier: PurchaseBillMatches['supplier'];
    const chosenSupplier = manual.supplierId ? suppliers.find((s) => s.id === manual.supplierId) : undefined;
    if (chosenSupplier) {
      for (const issue of issues) if (issue.code === 'supplier_missing') issue.severity = 'warning';
      supplier = { id: chosenSupplier.id, score: 1, method: 'manual', suggestions: [{ id: chosenSupplier.id, score: 1, label: chosenSupplier.supplierName }], createName: null };
    } else {
      const found = matchParty(data.supplier, suppliers.map((s) => ({ id: s.id, name: s.supplierName, gstin: s.taxId, phone: s.phone })));
      // No supplier on record: one is created from the bill (a near-miss is left to a person instead).
      const creates = !found.id && (manual.newSupplier === true || !found.suggestions.length) && Boolean(data.supplier.name);
      supplier = { ...found, createName: creates ? data.supplier.name : null };
      if (!found.id && !creates && data.supplier.name) {
        issues.push({ code: 'supplier_unmatched', severity: 'error', message: `Pick the supplier: "${data.supplier.name}" looks like one on record.` });
      }
    }

    const lines = data.lines.map((line, index) => {
      const chosen = manual.lineProducts?.[index];
      const product = chosen ? candidates.find((p) => p.id === chosen) : undefined;
      const match: ProductMatch = product
        ? { productId: product.id, score: 1, method: 'manual', suggestions: [] }
        : matchProduct(line, candidates, aliases, supplier.id ?? '');
      const picked = candidates.find((p) => p.id === match.productId);
      const createProduct = !match.productId && manual.newProducts?.[index] === true;
      if (createProduct) match.score = 1;
      if (!match.productId && !createProduct) {
        issues.push({ code: 'product_unmatched', severity: 'error', line: index + 1, message: `Line ${index + 1}: pick the product for "${line.name}".` });
      }
      if (!line.expiry && match.productId && needsExpiry.has(match.productId)) {
        issues.push({ code: 'expiry_missing', severity: 'error', line: index + 1, message: `Line ${index + 1}: ${line.name} needs its expiry date.` });
      }
      // What the bill's quantity is in the product's own unit: "2 Box" of something kept in pieces is not 2 pieces.
      const facts = products.find((p) => p.id === picked?.id);
      const got = facts && line.quantity !== null && line.quantity > 0 ? inStockUnit(facts, line.quantity, line.unit, manual.linePacks?.[index]) : null;
      if (got?.how === 'ask') issues.push({ code: 'unit_unclear', severity: 'error', line: index + 1, message: `Line ${index + 1} (${line.name}): ${unitQuestion(got)}` });
      const units = !got ? {} : got.how === 'ask' ? { unitAsk: { ask: got.ask, written: got.written, unit: got.unit } } : { factor: got.how === 'converted' ? got.factor : 1, stockQuantity: got.how === 'unit' ? got.stock.quantity : got.quantity };
      return { ...match, uom: got?.how === 'unit' ? got.unit : (picked?.uom ?? null), ...units, gstRate: line.taxRate ?? picked?.gstRate ?? null, ...(createProduct ? { createProduct } : {}) };
    });

    const shopId = ctx.shopId;
    let storageLocationId = manual.storageLocationId ?? null;
    if (shopId) {
      const locations = await this.prisma.storageLocation.findMany({ where: { shopId, isActive: true }, select: { id: true }, orderBy: { code: 'asc' }, take: 50 });
      if (storageLocationId && !locations.some((l) => l.id === storageLocationId)) storageLocationId = null;
      storageLocationId ??= locations[0]?.id ?? null;
    }
    if (!shopId || !storageLocationId) {
      issues.push({ code: 'no_storage_location', severity: 'error', message: 'This store has no active storage area to receive the goods into.' });
    }

    if (supplier.id && data.invoiceNumber) {
      const key = supplierInvoiceKey(supplier.id, data.invoiceNumber);
      if (key && (await this.prisma.supplierBillHeader.findFirst({ where: { supplierInvoiceKey: key }, select: { id: true } }))) {
        issues.push({ code: 'duplicate_bill', severity: 'error', message: `Bill ${data.invoiceNumber} from this supplier is already entered.` });
      }
    }

    const totals = billTotals(data);
    const scores = [supplier.createName || !data.supplier.name ? 1 : supplier.score, ...lines.map((l) => l.score)];
    const confidence = Math.min(...scores);
    const items = data.lines.map((l, i) => `${amountText(l, lines[i]!)} x ${productLabel(candidates, lines[i].productId) ?? `${l.name}${lines[i].createProduct ? ' (new product)' : ''}`}`);
    const summary =
      `Stock IN: ${shorten(items)}. Bill ${data.invoiceNumber ?? '(no number)'} ${rupees(manual.acceptTotals ? totals.total : (data.grandTotal ?? totals.total))}` +
      ` from ${chosenSupplier?.supplierName ?? suppliers.find((s) => s.id === supplier.id)?.supplierName ?? `${data.supplier.name ?? 'an unknown supplier'} (new supplier)`}.`;
    return {
      matches: { kind: 'PURCHASE_BILL', shopId, supplier, lines, storageLocationId, totals },
      issues,
      confidence,
      summary,
    };
  }

  private async payment(data: PaymentReceiptData, ctx: Context, manual: ManualChoices): Promise<Evaluation> {
    const issues = checkPaymentReceipt(data, ctx.today);
    const customers = await this.prisma.customer.findMany({
      where: { shop: { companyId: ctx.companyId }, isActive: true },
      select: { id: true, customerName: true, taxId: true, phone: true, shopId: true },
    });
    let customer: PartyMatch;
    const chosen = manual.customerId ? customers.find((c) => c.id === manual.customerId) : undefined;
    if (ctx.senderCustomerId) {
      // A customer's own number pays only their own bills.
      const own = customers.find((c) => c.id === ctx.senderCustomerId);
      customer = { id: ctx.senderCustomerId, score: 1, method: 'sender', suggestions: own ? [{ id: own.id, score: 1, label: own.customerName }] : [] };
    } else if (chosen) {
      customer = { id: chosen.id, score: 1, method: 'manual', suggestions: [{ id: chosen.id, score: 1, label: chosen.customerName }] };
    } else {
      customer = matchParty(data.payer, customers.map((c) => ({ id: c.id, name: c.customerName, gstin: c.taxId, phone: c.phone })));
    }
    if (!customer.id) issues.push({ code: 'customer_unmatched', severity: 'error', message: `Pick the customer who paid${data.payer.name ? ` ("${data.payer.name}")` : ''}.` });

    const open = (inv: Parameters<typeof invoiceOpenBalance>[0]) => invoiceOpenBalance(inv).toNumber();
    let invoice: PaymentMatches['invoice'] = null;
    let suggestions: PaymentMatches['invoiceSuggestions'] = [];
    const select = { id: true, invoiceNumber: true, customerId: true, status: true, totalValue: true, paidValue: true, creditedValue: true, shopId: true } as const;
    const wanted = manual.invoiceId
      ? await this.prisma.invoiceHeader.findFirst({ where: { id: manual.invoiceId, shop: { companyId: ctx.companyId } }, select })
      : data.invoiceNumber
        ? await this.prisma.invoiceHeader.findFirst({ where: { invoiceNumber: { equals: data.invoiceNumber, mode: 'insensitive' }, shop: { companyId: ctx.companyId } }, select })
        : null;
    if (wanted) {
      if (customer.id && wanted.customerId !== customer.id) {
        issues.push({ code: 'invoice_other_customer', severity: 'error', message: `Invoice ${wanted.invoiceNumber} is not this customer's.` });
      } else {
        invoice = { id: wanted.id, number: wanted.invoiceNumber, openBalance: open(wanted) };
        if (wanted.status === InvoiceStatus.VOID) issues.push({ code: 'invoice_void', severity: 'error', message: `Invoice ${wanted.invoiceNumber} is void.` });
        if (wanted.status === InvoiceStatus.DRAFT) issues.push({ code: 'invoice_draft', severity: 'error', message: `Invoice ${wanted.invoiceNumber} is still a draft.` });
      }
    } else if (data.invoiceNumber) {
      issues.push({ code: 'invoice_not_found', severity: 'error', message: `No invoice ${data.invoiceNumber} was found.` });
    }
    if (!invoice && customer.id) {
      const openInvoices = await this.prisma.invoiceHeader.findMany({
        where: { customerId: customer.id, status: { in: [InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID] } },
        select,
        orderBy: { invoiceDate: 'asc' },
        take: 20,
      });
      suggestions = openInvoices.map((inv) => ({ id: inv.id, number: inv.invoiceNumber, openBalance: open(inv) })).filter((inv) => inv.openBalance > 0);
      // The bill this pays: the one whose balance is exactly the amount, else the only open one.
      const exact = suggestions.filter((inv) => close(inv.openBalance, data.amount ?? 0) && Math.abs(inv.openBalance - (data.amount ?? 0)) < 0.01);
      if (!data.invoiceNumber && exact.length === 1) invoice = exact[0];
      else if (!data.invoiceNumber && suggestions.length === 1) invoice = suggestions[0];
      if (!invoice && !issues.some((i) => i.code.startsWith('invoice_'))) {
        issues.push({ code: 'invoice_unknown', severity: 'error', message: suggestions.length ? 'Pick the invoice this payment is for.' : 'This customer has no unpaid invoice.' });
      }
    }
    if (invoice && (data.amount ?? 0) > invoice.openBalance + 0.001) {
      issues.push({ code: 'amount_over_balance', severity: 'error', message: `${rupees(data.amount ?? 0)} is more than the ${rupees(invoice.openBalance)} still due on ${invoice.number}.` });
    }
    if (data.reference && invoice) {
      const dup = await this.prisma.paymentReceipt.findFirst({ where: { reference: data.reference, invoiceId: invoice.id, reversedAt: null }, select: { id: true } });
      if (dup) issues.push({ code: 'duplicate_payment', severity: 'error', message: `A payment with reference ${data.reference} is already recorded on ${invoice.number}.` });
    }
    const shopId = customers.find((c) => c.id === customer.id)?.shopId ?? ctx.shopId;
    const name = customers.find((c) => c.id === customer.id)?.customerName ?? data.payer.name ?? 'an unknown customer';
    const confidence = Math.min(customer.score, invoice ? 1 : 0);
    const summary =
      `Payment ${rupees(data.amount ?? 0)} from ${name}${invoice ? ` against invoice ${invoice.number}` : ''}` +
      `${data.method ? ` (${data.method}` : ''}${data.reference ? `${data.method ? ', ' : ' ('}ref ${data.reference})` : data.method ? ')' : ''}.`;
    return { matches: { kind: 'PAYMENT_RECEIPT', shopId, customer, invoice, invoiceSuggestions: suggestions }, issues, confidence, summary };
  }

  private async card(data: VisitingCardData, ctx: Context, manual: ManualChoices): Promise<Evaluation> {
    const issues = checkVisitingCard(data);
    const customers = await this.prisma.customer.findMany({
      where: { shop: { companyId: ctx.companyId }, isActive: true },
      select: { id: true, customerName: true, taxId: true, phone: true },
    });
    let existing: PartyMatch;
    const chosen = manual.customerId ? customers.find((c) => c.id === manual.customerId) : undefined;
    if (manual.createNew) existing = { id: null, score: 1, method: 'manual', suggestions: [] };
    else if (chosen) existing = { id: chosen.id, score: 1, method: 'manual', suggestions: [] };
    else existing = matchParty({ name: data.name, gstin: data.gstin, phone: data.phone ?? data.altPhone }, customers.map((c) => ({ id: c.id, name: c.customerName, gstin: c.taxId, phone: c.phone })));

    // A customer that only looks alike may be the same one: a person decides (update it, or add a new one).
    const lookalike = !existing.id && existing.method !== 'manual' && existing.suggestions.some((s) => s.score >= SUGGEST_MATCH);
    if (lookalike) issues.push({ code: 'possible_duplicate', severity: 'error', message: `"${data.name}" looks like ${existing.suggestions[0].label}: update that customer, or add a new one.` });
    const confidence = existing.id ? existing.score : lookalike ? Math.min(AUTO_MATCH - 0.01, existing.score) : 1;
    const gstin = data.gstin && isValidGstin(data.gstin) ? ` GSTIN ${data.gstin.toUpperCase()}` : '';
    const summary = existing.id
      ? `Update customer ${customers.find((c) => c.id === existing.id)?.customerName}: fill in the missing details from the card.`
      : `New customer: ${data.name}${data.phone ? `, ${data.phone}` : ''}${gstin}${data.city ? `, ${data.city}` : ''}.`;
    return { matches: { kind: 'VISITING_CARD', shopId: ctx.shopId, existing }, issues, confidence, summary };
  }
}

/** What the person already decided is not a stop any more: the issue stays, as a note. */
function settle(issues: IntakeIssue[], manual: ManualChoices): void {
  for (const issue of issues) {
    if (manual.noInvoiceNumber && issue.code === 'invoice_number_missing') issue.severity = 'warning';
    if (manual.acceptTotals && ['subtotal_mismatch', 'tax_mismatch', 'total_mismatch'].includes(issue.code)) issue.severity = 'warning';
  }
}

function productLabel(products: Array<{ id: string; description: string }>, id: string | null): string | null {
  return id ? (products.find((p) => p.id === id)?.description ?? null) : null;
}

function shorten(items: string[]): string {
  return items.length <= 4 ? items.join(', ') : `${items.slice(0, 3).join(', ')} and ${items.length - 3} more`;
}

export { hasErrors, lineBase };
