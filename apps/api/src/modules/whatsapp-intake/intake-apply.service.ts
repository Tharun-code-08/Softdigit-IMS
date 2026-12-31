import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { Prisma, WhatsAppIntakeDocType } from '@prisma/client';
import { holdsPermission } from '../../common/auth/permission-catalog';
import type { RequestUser } from '../../common/types/request-user';
import { isValidGstin } from '../../common/utils/gstin';
import { PrismaService } from '../../prisma/prisma.service';
import { methodCode } from '../agent-platform/ai/tools/write/payment-write-tools.service';
import { validateAsDto } from '../agent-platform/tasks/validate-payload';
import { CustomersService } from '../customers/customers.service';
import { CreateCustomerDto } from '../customers/dto/create-customer.dto';
import { CreateGoodsReceiptDto } from '../goods-receipts/dto/create-goods-receipt.dto';
import { GoodsReceiptsService } from '../goods-receipts/goods-receipts.service';
import { CreatePaymentDto } from '../payments/dto/create-payment.dto';
import { PaymentsService } from '../payments/payments.service';
import { CreateBillFromGoodsReceiptDto } from '../supplier-bills/dto/create-supplier-bill.dto';
import { SupplierBillsService } from '../supplier-bills/supplier-bills.service';
import { CreateSupplierDto } from '../suppliers/dto/create-supplier.dto';
import { SuppliersService } from '../suppliers/suppliers.service';
import { lineBase } from './intake-checks';
import type { CardMatches, IntakeMatches, PaymentMatches, PurchaseBillMatches } from './intake-evaluate.service';
import { aliasKey, phoneKey } from '../../common/matching/name-matching';
import type { PaymentReceiptData, PurchaseBillData, VisitingCardData } from './intake.schemas';
import { CreateProductDto } from '../products/dto/create-product.dto';
import { ProductsService } from '../products/products.service';

/** What applying made, step by step; saved after every step so a retry carries on instead of repeating it. */
export type AppliedRefs = {
  supplierId?: string;
  supplierCreated?: boolean;
  /** By line index: products added with the bill. */
  productIds?: Record<number, string>;
  productCodes?: string[];
  goodsReceiptId?: string;
  goodsReceiptNumber?: string;
  goodsReceiptPosted?: boolean;
  supplierBillId?: string;
  supplierBillNumber?: string;
  paymentId?: string;
  receiptNumber?: string;
  customerId?: string;
  customerCreated?: boolean;
  customerUpdatedFields?: string[];
};

export type ApplyInput = {
  id: string;
  companyId: string;
  docType: WhatsAppIntakeDocType;
  data: unknown;
  matches: IntakeMatches;
  appliedRefs: AppliedRefs;
  createdAt: Date;
};

export class IntakeApplyError extends Error {}

const toDate = (d: Date) => d.toISOString().slice(0, 10);

/** The bill's quantity in the unit it is received in. */
const received = (line: { quantity: number | null }, match: { factor?: number }): number => Math.round((line.quantity ?? 1) * (match.factor ?? 1) * 1000) / 1000;

/**
 * Applies a confirmed document through the services the screens use, so every rule they enforce (permissions aside,
 * which are checked here as the routes would) applies here too: stock moves only when a goods receipt is posted, a
 * supplier invoice number cannot be billed twice, stock can never go negative. Each step has an idempotency key made
 * from the document id, and what it made is saved before the next step runs.
 */
@Injectable()
export class IntakeApplyService {
  private readonly logger = new Logger(IntakeApplyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly suppliers: SuppliersService,
    private readonly goodsReceipts: GoodsReceiptsService,
    private readonly supplierBills: SupplierBillsService,
    private readonly payments: PaymentsService,
    private readonly customers: CustomersService,
    private readonly products: ProductsService,
  ) {}

  /** The permissions a person needs to apply this document (the same as the screens' routes). */
  static missingPermission(user: RequestUser, input: Pick<ApplyInput, 'docType' | 'matches'>): string | null {
    const has = (p: string) => holdsPermission(user.permissions, p);
    const billing = has('shop:write') || has('billing:write');
    if (input.docType === WhatsAppIntakeDocType.PURCHASE_BILL) {
      if (!has('goods_receipt:create')) return 'goods_receipt:create';
      const m = input.matches as PurchaseBillMatches;
      if (!m.supplier.id && !has('supplier:write')) return 'supplier:write';
      if (m.lines.some((l) => !l.productId && l.createProduct) && !has('product:write')) return 'product:write';
      if (!billing) return 'shop:write or billing:write';
      return null;
    }
    if (input.docType === WhatsAppIntakeDocType.PAYMENT_RECEIPT) return billing ? null : 'shop:write or billing:write';
    if (input.docType === WhatsAppIntakeDocType.VISITING_CARD) return has('shop:write') ? null : 'shop:write';
    return 'not supported';
  }

  async apply(user: RequestUser, input: ApplyInput, onStep: (refs: AppliedRefs, note: string) => Promise<void>): Promise<AppliedRefs> {
    const missing = IntakeApplyService.missingPermission(user, input);
    if (missing) throw new ForbiddenException(`You need the ${missing} permission to apply this document.`);
    if (input.docType === WhatsAppIntakeDocType.PURCHASE_BILL) return this.purchaseBill(user, input, onStep);
    if (input.docType === WhatsAppIntakeDocType.PAYMENT_RECEIPT) return this.payment(user, input, onStep);
    if (input.docType === WhatsAppIntakeDocType.VISITING_CARD) return this.card(user, input, onStep);
    throw new IntakeApplyError(`${input.docType} cannot be applied yet`);
  }

  private key(input: ApplyInput, step: string): string {
    return `wi:${input.id}:${step}`;
  }

  private async purchaseBill(user: RequestUser, input: ApplyInput, onStep: (refs: AppliedRefs, note: string) => Promise<void>): Promise<AppliedRefs> {
    const data = input.data as PurchaseBillData;
    const m = input.matches as PurchaseBillMatches;
    const refs: AppliedRefs = { ...input.appliedRefs };
    if (!m.shopId || !m.storageLocationId) throw new IntakeApplyError('There is no store or storage area to receive the goods into.');
    if (m.lines.some((l) => !l.productId && !l.createProduct)) throw new IntakeApplyError('Every line needs a product before the bill can be applied.');

    // 1. The supplier: the matched one, or a new one from the bill.
    if (!refs.supplierId) {
      if (m.supplier.id) {
        refs.supplierId = m.supplier.id;
      } else {
        const name = m.supplier.createName ?? data.supplier.name;
        if (!name) throw new IntakeApplyError('The supplier is not known.');
        const dto = await validateAsDto(CreateSupplierDto, {
          supplierName: name,
          ...(data.supplier.gstin && isValidGstin(data.supplier.gstin) ? { taxId: data.supplier.gstin.toUpperCase() } : {}),
          ...(data.supplier.phone ? { phone: data.supplier.phone } : {}),
          ...(data.supplier.address ? { street: data.supplier.address.slice(0, 250) } : {}),
          idempotencyKey: this.key(input, 'supplier'),
        });
        const supplier = (await this.suppliers.create(user, dto)) as { id: string };
        refs.supplierId = supplier.id;
        refs.supplierCreated = true;
      }
      await onStep(refs, refs.supplierCreated ? 'Supplier created' : 'Supplier matched');
    }
    const supplier = await this.prisma.supplier.findFirst({ where: { id: refs.supplierId, companyId: input.companyId }, select: { supplierName: true } });
    if (!supplier) throw new IntakeApplyError('The supplier is no longer on record.');

    // 1b. The products the bill brings that were not on file, kept by line so a retry does not add them twice.
    const productIds = m.lines.map((l, i) => l.productId ?? refs.productIds?.[i] ?? null);
    for (const [i, line] of m.lines.entries()) {
      if (productIds[i] || !line.createProduct) continue;
      const paper = data.lines[i];
      const cost = Math.round((lineBase(paper) / (paper.quantity ?? 1)) * 100) / 100;
      const dto = await validateAsDto(CreateProductDto, {
        productCode: 'AUTO',
        description: paper.name.slice(0, 200),
        category: 'General',
        uom: paper.unit?.trim() || 'pcs',
        purchasePrice: cost,
        // The bill does not say what it sells for: the cost, until someone sets the price.
        sellingPrice: cost,
        ...(line.gstRate !== null ? { gstRate: line.gstRate } : {}),
        ...(paper.hsn && /^\d{4}(\d{2}){0,2}$/.test(paper.hsn) ? { hsnCode: paper.hsn } : {}),
        plants: [{ shopId: m.shopId, storageLocationId: m.storageLocationId, openingStock: 0 }],
      });
      // A try that stopped right after adding it: the same product, not a second one.
      const made = await this.prisma.product.findFirst({ where: { companyId: input.companyId, description: dto.description, createdAt: { gte: input.createdAt } }, select: { id: true, productCode: true } });
      const product = made ?? (await this.products.create(user, dto, { generateCode: true })) as unknown as { id: string; productCode: string };
      productIds[i] = product.id;
      refs.productIds = { ...refs.productIds, [i]: product.id };
      refs.productCodes = [...(refs.productCodes ?? []), product.productCode];
      await onStep(refs, `Product ${product.productCode} created`);
    }

    // 2. The goods receipt (stock in once posted), dated as the bill so a retry on another day sends the same request.
    const grDate = data.invoiceDate ?? toDate(input.createdAt);
    if (!refs.goodsReceiptId) {
      const dto = await validateAsDto(CreateGoodsReceiptDto, {
        grDate,
        shopId: m.shopId,
        receiptSource: 'OUTSIDE',
        supplierName: supplier.supplierName,
        ...(data.invoiceNumber ? { supplierRef: data.invoiceNumber } : {}),
        remarks: `From a WhatsApp photo of bill ${data.invoiceNumber ?? ''}`.trim(),
        items: data.lines.map((line, i) => ({
          productId: productIds[i],
          quantity: received(line, m.lines[i]!),
          uom: m.lines[i].uom ?? line.unit ?? 'EA',
          purchaseRate: Math.round((lineBase(line) / received(line, m.lines[i]!)) * 100) / 100,
          ...(line.batch ? { batchNumber: line.batch } : {}),
          ...(line.expiry ? { expiryDate: line.expiry } : {}),
          storageLocationId: m.storageLocationId,
        })),
        idempotencyKey: this.key(input, 'gr'),
      });
      const gr = (await this.goodsReceipts.create(user, dto)) as { id: string; grNumber: string };
      refs.goodsReceiptId = gr.id;
      refs.goodsReceiptNumber = gr.grNumber;
      await onStep(refs, `Goods receipt ${gr.grNumber} created`);
    }

    // 3. Post it: this is where stock goes up.
    if (!refs.goodsReceiptPosted) {
      await this.goodsReceipts.post(user, refs.goodsReceiptId, this.key(input, 'gr-post'));
      refs.goodsReceiptPosted = true;
      await onStep(refs, `Goods receipt ${refs.goodsReceiptNumber ?? ''} posted: stock in`);
    }

    // 4. The supplier bill from the receipt, at the bill's tax rates.
    if (!refs.supplierBillId) {
      const items = await this.prisma.goodsReceiptItem.findMany({ where: { grHeaderId: refs.goodsReceiptId }, select: { id: true, productId: true, quantity: true } });
      const unused = [...items];
      const lines = data.lines.map((line, i) => {
        const at = unused.findIndex((it) => it.productId === productIds[i] && Math.abs(Number(it.quantity) - (m.lines[i]!.stockQuantity ?? line.quantity ?? 0)) < 0.0005);
        const item = at >= 0 ? unused.splice(at, 1)[0] : null;
        return item && m.lines[i].gstRate !== null ? { grItemId: item.id, gstRate: m.lines[i].gstRate } : null;
      });
      const dto = await validateAsDto(CreateBillFromGoodsReceiptDto, {
        supplierId: refs.supplierId,
        ...(data.invoiceNumber ? { supplierInvoiceNumber: data.invoiceNumber } : {}),
        ...(data.invoiceDate ? { supplierInvoiceDate: data.invoiceDate, billDate: data.invoiceDate } : {}),
        remarks: 'From a WhatsApp photo of the bill',
        ...(lines.some(Boolean) ? { lines: lines.filter(Boolean) } : {}),
        idempotencyKey: this.key(input, 'bill'),
      });
      const bill = (await this.supplierBills.createFromGoodsReceipt(user, refs.goodsReceiptId!, dto)) as { id: string; billNumber: string };
      refs.supplierBillId = bill.id;
      refs.supplierBillNumber = bill.billNumber;
      await onStep(refs, `Supplier bill ${bill.billNumber} created`);
    }

    await this.learnAliases(input.companyId, refs.supplierId!, data, productIds, m);
    return refs;
  }

  private async payment(user: RequestUser, input: ApplyInput, onStep: (refs: AppliedRefs, note: string) => Promise<void>): Promise<AppliedRefs> {
    const data = input.data as PaymentReceiptData;
    const m = input.matches as PaymentMatches;
    const refs: AppliedRefs = { ...input.appliedRefs };
    if (refs.paymentId) return refs;
    if (!m.invoice) throw new IntakeApplyError('Pick the invoice this payment is for.');
    const method = methodCode(data.method);
    const dto = await validateAsDto(CreatePaymentDto, {
      invoiceId: m.invoice.id,
      amount: data.amount,
      ...(data.paymentDate ? { receiptDate: data.paymentDate } : {}),
      ...(method ? { method } : {}),
      ...(data.reference ? { reference: data.reference } : {}),
      remarks: 'From a WhatsApp photo of the receipt',
      idempotencyKey: this.key(input, 'payment'),
    });
    const receipt = (await this.payments.create(user, dto)) as { id: string; receiptNumber?: string | null };
    refs.paymentId = receipt.id;
    refs.receiptNumber = receipt.receiptNumber ?? undefined;
    await onStep(refs, `Payment ${receipt.receiptNumber ?? ''} recorded on ${m.invoice.number}`);
    return refs;
  }

  private async card(user: RequestUser, input: ApplyInput, onStep: (refs: AppliedRefs, note: string) => Promise<void>): Promise<AppliedRefs> {
    const data = input.data as VisitingCardData;
    const m = input.matches as CardMatches;
    const refs: AppliedRefs = { ...input.appliedRefs };
    if (refs.customerId) return refs;
    const gstin = data.gstin && isValidGstin(data.gstin) ? data.gstin.toUpperCase() : undefined;
    const email = data.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email) ? data.email : undefined;
    const phone = data.phone ?? data.altPhone ?? undefined;
    const details = { email, phone, taxId: gstin, street: data.street ?? undefined, city: data.city ?? undefined, state: data.state ?? undefined, postalCode: data.postalCode ?? undefined };

    if (m.existing.id) {
      // Fill in only what the customer is missing; nothing on record is overwritten by a photo.
      const current = await this.prisma.customer.findFirst({ where: { id: m.existing.id, shop: { companyId: input.companyId } } });
      if (!current) throw new IntakeApplyError('That customer is no longer on record.');
      const patch: Record<string, string> = {};
      for (const [field, value] of Object.entries(details)) {
        if (value && !(current as Record<string, unknown>)[field]) patch[field] = value;
      }
      if (Object.keys(patch).length) await this.customers.update(user, current.id, patch as never);
      refs.customerId = current.id;
      refs.customerUpdatedFields = Object.keys(patch);
      await onStep(refs, Object.keys(patch).length ? `Customer updated (${Object.keys(patch).join(', ')})` : 'Customer already had these details');
      return refs;
    }

    // Creating has no idempotency key: a retry finds the customer the first attempt made (same name and phone).
    const twin = await this.prisma.customer.findMany({
      where: { shop: { companyId: input.companyId }, customerName: { equals: data.name, mode: 'insensitive' } },
      select: { id: true, phone: true },
      take: 10,
    });
    const made = twin.find((c) => (phone ? phoneKey(c.phone) === phoneKey(phone) : !c.phone));
    if (made) {
      refs.customerId = made.id;
      refs.customerCreated = false;
      await onStep(refs, 'Customer already on record');
      return refs;
    }
    const dto = await validateAsDto(CreateCustomerDto, {
      customerName: data.name,
      ...Object.fromEntries(Object.entries(details).filter(([, v]) => v)),
      ...(m.shopId ? { shopId: m.shopId } : {}),
    });
    const customer = (await this.customers.create(user, dto)) as { id: string };
    refs.customerId = customer.id;
    refs.customerCreated = true;
    await onStep(refs, 'Customer created');
    return refs;
  }

  /** Remembers each bill name as the product it was applied as, so the next bill from this supplier matches it. */
  private async learnAliases(companyId: string, supplierId: string, data: PurchaseBillData, productIds: Array<string | null>, m: PurchaseBillMatches): Promise<void> {
    for (const [i, line] of data.lines.entries()) {
      const productId = productIds[i];
      const key = aliasKey(line.name);
      if (!productId || !key || m.lines[i].method === 'code' || m.lines[i].method === 'barcode') continue;
      await this.prisma.whatsAppIntakeProductAlias
        .upsert({
          where: { companyId_supplierKey_aliasKey: { companyId, supplierKey: supplierId, aliasKey: key } },
          create: { companyId, supplierKey: supplierId, aliasKey: key, productId },
          update: { productId, uses: { increment: 1 }, lastUsedAt: new Date() },
        })
        .catch((err: Prisma.PrismaClientKnownRequestError) => this.logger.warn(`Could not remember a bill name: ${err.message}`));
    }
  }
}
