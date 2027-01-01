import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { DocumentStatus, InvoiceKind, InvoiceStatus, ReturnStatus, SalesOrderStatus, SupplierBillStatus, SupplierReturnReasonCode } from '@prisma/client';
import { ModuleAccessService } from '@/common/config/module-access.service';
import type { RequestUser } from '@/common/types/request-user';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { DeliveryNotesService } from '@/modules/dispatch/delivery-notes.service';
import { GoodsReceiptsService } from '@/modules/goods-receipts/goods-receipts.service';
import { ReturnsService } from '@/modules/returns/returns.service';
import { SupplierBillsService } from '@/modules/supplier-bills/supplier-bills.service';
import { PrismaService } from '@/prisma/prisma.service';
import { activeLines, isSale, ownProductsOnly, type DraftAsk, type DraftChoice, type DraftLine, type ReadingDraft } from './reading-draft';
import { perUnitMoney } from '@/modules/units/stock-unit';
import { stockQuantity, stockRate } from './draft-units';
import { withRecordFields } from './record-fields';
import { PreCommitTaskStepError } from '../tasks/task-executor.service';

const REASONS: DraftChoice[] = [
  { id: SupplierReturnReasonCode.DAMAGED, label: 'Damaged' },
  { id: SupplierReturnReasonCode.WRONG_ITEM, label: 'Wrong item' },
  { id: SupplierReturnReasonCode.EXPIRED, label: 'Expired' },
  { id: SupplierReturnReasonCode.EXCESS, label: 'Excess' },
];

/** Fills an ask with `fallback` unless the person's own earlier choice is still possible. */
type Keep = (ask: Omit<DraftAsk, 'chosen'>, fallback: DraftChoice | null) => void;

const only = (options: DraftChoice[]) => (options.length === 1 ? options[0]! : null);

/** The supplier bill's receipt when there is none yet: approving receives the goods first. */
export const NEW_RECEIPT = 'new';

/** A customer return that names no bill: offered only to those allowed to take one. No GST is reversed. */
export const NO_BILL = 'none';
const NO_BILL_CHOICE: DraftChoice = { id: NO_BILL, label: 'No bill (no GST is reversed)' };
/** How many of a customer's bills are offered, how many are read at a time, and the most one return looks through. */
const BILLS_OFFERED = 8;
const BILLS_PAGE = 50;
const BILLS_LOOKED_AT = 500;

/** A bill as a return sees it: its lines and what of each can still come back. */
type Bill = Awaited<ReturnType<ReturnsService['returnableBill']>>;
type ReturnedItem = { productId: string; uom?: string; billLineNo?: number; quantity: number; unitPrice?: number };

const day = (date: Date) => date.toISOString().slice(0, 10);

/** Each product's quantity, added up over the rows that name it. */
const totals = <T>(items: T[], product: (i: T) => string, quantity: (i: T) => number): Map<string, number> => {
  const out = new Map<string, number>();
  for (const item of items) out.set(product(item), (out.get(product(item)) ?? 0) + quantity(item));
  return out;
};

/** What the note's lines say, by product. */
const wanted = (draft: ReadingDraft) =>
  totals(
    activeLines(draft).filter((l) => l.productId),
    (l) => l.productId!,
    stockQuantity,
  );

/** What a receipt holds of each product. */
const received = (items: Array<{ productId: string; quantity: unknown }>) =>
  totals(
    items,
    (i) => i.productId,
    (i) => Number(i.quantity),
  );

const covers = (have: Map<string, number>, want: Map<string, number>) => want.size > 0 && [...want].every(([id, qty]) => (have.get(id) ?? 0) >= qty);
const same = (have: Map<string, number>, want: Map<string, number>) => have.size === want.size && [...want].every(([id, qty]) => have.get(id) === qty);

/**
 * The notes that are made against something already recorded: a delivery note against a confirmed order, a supplier
 * return and a supplier bill against a posted goods receipt, a customer return against the bill the goods were sold on
 * (or, for those allowed, against none). This finds the records a note can be made against (the person sees and picks;
 * one possibility is filled in for them), and runs the approved draft through the same services the pages use.
 */
@Injectable()
export class NoteDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly returns: ReturnsService,
    private readonly deliveryNotes: DeliveryNotesService,
    private readonly bills: SupplierBillsService,
    private readonly goodsReceipts: GoodsReceiptsService,
    private readonly modules: ModuleAccessService,
  ) {}

  /** Puts the party on file (by name) and lists the records to choose from, keeping a choice that is still possible. */
  async annotate(user: RequestUser, draft: ReadingDraft): Promise<void> {
    const companyId = user.companyId!;
    const customerNote = draft.action === 'customer_return' || draft.action === 'delivery_note';
    const supplierNote = draft.action === 'supplier_return' || draft.action === 'supplier_bill';
    if (!ownProductsOnly(draft.action)) {
      await this.newProductLocation(draft);
      // Said to be on file or new as approving would find it: by name, in the shop the order or quotation is for.
      if (isSale(draft.action)) await this.customerOnFile(draft);
      return;
    }
    if (!customerNote && !supplierNote) return;
    if (customerNote) await this.customerOnFile(draft);
    const isOtherSupplier = supplierNote && !draft.supplier.id;
    if (supplierNote && draft.supplier.name && !draft.supplier.id) {
      const found = await this.prisma.supplier.findFirst({
        where: { companyId, isActive: true, supplierName: { equals: draft.supplier.name.trim(), mode: 'insensitive' } },
        select: { id: true, supplierName: true },
      });
      if (found) draft.supplier = { id: found.id, name: found.supplierName };
    }

    const before = new Map((draft.asks ?? []).map((a) => [a.field, a]));
    // Receiving the goods was chosen by what the supplier named before has waiting.
    if (draft.action === 'supplier_bill' && isOtherSupplier) before.delete('document');
    const asks: DraftAsk[] = [];
    const keep: Keep = (ask, fallback) => {
      const earlier = before.get(ask.field);
      // Receiving the goods stands only while the question is the one it was chosen for: that names the receipt of another shop.
      const isAskedAnew = earlier?.chosen?.id === NEW_RECEIPT && earlier.question !== ask.question;
      const chosen = (isAskedAnew ? undefined : ask.options.find((o) => o.id === earlier?.chosen?.id)) ?? fallback;
      asks.push({ ...ask, chosen });
    };
    const bills = draft.action === 'customer_return' ? await this.billsHolding(user, draft) : [];
    if (draft.action === 'customer_return') this.billAsk(user, draft, bills, keep);
    if (draft.action === 'delivery_note') {
      const orders = await this.ordersToDeliver(draft);
      keep(
        {
          field: 'document',
          label: 'Sales order',
          question: 'Which order is being delivered?',
          none: 'No confirmed order of this customer still has all of these to deliver. Confirm the sales order first.',
          options: orders,
        },
        only(orders),
      );
    }
    if (draft.action === 'supplier_return') {
      const receipts = await this.receipts(draft);
      keep(
        {
          field: 'document',
          label: 'Goods receipt',
          question: 'Which goods receipt did these come in on?',
          none: 'No posted goods receipt from this supplier has these items.',
          options: receipts,
        },
        only(receipts),
      );
    }
    if (draft.action === 'supplier_bill') {
      await this.billAsks(user, draft, keep);
      const chosen = asks.find((a) => a.field === 'document')?.chosen?.id;
      await this.receiptLines(draft, chosen === NEW_RECEIPT, keep);
      if (chosen && chosen !== NEW_RECEIPT && !draft.problem) draft.problem = await this.billProblem(user, draft, chosen);
    }
    // Why goods go back is never guessed.
    if (draft.action === 'supplier_return') keep({ field: 'reason', label: 'Reason', question: 'Why are they going back?', none: '', options: REASONS }, null);
    if (asks.length) draft.asks = asks;
    if (draft.action === 'customer_return') await this.priceReturnDraft(user, draft, bills);
  }

  /**
   * The draft's customer by name, among those of its shop. A draft keeps a customer it already has only while that is
   * one of them: a photo is matched against the whole company's customers.
   */
  private async customerOnFile(draft: ReadingDraft): Promise<void> {
    const party = draft.customer;
    if (party?.id) {
      const own = await this.prisma.customer.findFirst({ where: { id: party.id, shopId: draft.shop.id, isActive: true }, select: { id: true } });
      if (!own) {
        // Back to what was written: the other shop's spelling of the name is not this one's.
        const { said, ...rest } = party;
        draft.customer = { ...rest, id: null, name: said ?? party.name };
      }
    }
    if (!draft.customer?.name || draft.customer.id) return;
    const found = await this.prisma.customer.findFirst({
      where: { shopId: draft.shop.id, isActive: true, customerName: { equals: draft.customer.name.trim(), mode: 'insensitive' } },
      select: { id: true, customerName: true },
    });
    if (found) draft.customer = { ...draft.customer, id: found.id, name: found.customerName };
  }

  /** This customer's latest bills that still have all of these to give back. */
  private async billsHolding(user: RequestUser, draft: ReadingDraft): Promise<Bill[]> {
    const want = wanted(draft);
    if (!draft.customer?.id || !want.size) return [];
    const ids = [...want.keys()];
    const lineFields = { select: { productId: true, quantity: true } } as const;
    const byProduct = (items: Array<{ productId: string | null; quantity: unknown }> = []) =>
      totals(
        items.filter((i) => i.productId),
        (i) => i.productId!,
        (i) => Number(i.quantity),
      );
    const out: Bill[] = [];
    // Newest first, until the list is full: how many bills lie between now and the right one is not known.
    for (let skip = 0; skip < BILLS_LOOKED_AT; skip += BILLS_PAGE) {
      const invoices = await this.prisma.invoiceHeader.findMany({
        where: {
          customerId: draft.customer.id,
          shopId: draft.shop.id,
          kind: InvoiceKind.INVOICE,
          status: { notIn: [InvoiceStatus.DRAFT, InvoiceStatus.VOID] },
          // Every product, on the bill's own lines or on its order's (a till bill keeps no lines of its own).
          AND: ids.map((productId) => ({ OR: [{ items: { some: { productId } } }, { salesOrder: { items: { some: { productId } } } }] })),
        },
        select: { id: true, items: lineFields, salesOrder: { select: { items: lineFields } } },
        orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: BILLS_PAGE,
      });
      for (const invoice of invoices) {
        // Not worth reading in full when it never held this many.
        const own = byProduct(invoice.items);
        const ordered = byProduct(invoice.salesOrder?.items);
        if (![...want].every(([id, qty]) => Math.max(own.get(id) ?? 0, ordered.get(id) ?? 0) >= qty)) continue;
        const bill = await this.returns.returnableBill(user, invoice.id);
        const left = totals(
          bill.lines.filter((l) => l.productId),
          (l) => l.productId!,
          (l) => Number(l.remaining),
        );
        if (!bill.refusal && covers(left, want)) out.push(bill);
        if (out.length === BILLS_OFFERED) return out;
      }
      if (invoices.length < BILLS_PAGE) break;
    }
    return out;
  }

  /** Which bill the goods were sold on. Taking them back without one is never filled in by itself. */
  private billAsk(user: RequestUser, draft: ReadingDraft, bills: Bill[], keep: Keep): void {
    const options = bills.map((b) => ({ id: b.invoiceId, label: `${b.invoiceNumber} (${day(b.invoiceDate)})` }));
    const mayTakeWithoutBill = Boolean(draft.customer?.id) && user.permissions.includes('returns:no_bill');
    const nothing = 'No bill of this customer was found with all of these left to return.';
    keep(
      {
        field: 'document',
        label: 'Invoice',
        question: options.length || !mayTakeWithoutBill ? 'Which invoice were these sold on?' : `${nothing} Take them back without a bill?`,
        none: `${nothing} Check the items and quantities: only an owner or a manager can take a return without a bill.`,
        options: mayTakeWithoutBill ? [...options, NO_BILL_CHOICE] : options,
      },
      only(options),
    );
  }

  /**
   * With a bill chosen (or none, on purpose), the lines take the bill's prices where the paper and the person gave none,
   * and the draft shows the credit as the server would work it out, or why it would be refused.
   */
  private async priceReturnDraft(user: RequestUser, draft: ReadingDraft, bills: Bill[]): Promise<void> {
    draft.problem = null;
    delete draft.credit;
    const chosen = draft.asks?.find((a) => a.field === 'document')?.chosen?.id;
    if (!chosen) return;
    const bill = bills.find((b) => b.invoiceId === chosen);
    const lines = activeLines(draft);
    for (const line of lines) {
      const sold = bill?.lines.find((l) => l.productId === line.productId && Number(l.remaining) > 0);
      if (!sold || !(line.rate === null || line.rateFromCatalog || line.rateFromBill)) continue;
      line.rate = perUnitMoney(Number(sold.netUnitPrice) * (line.rateFactor ?? 1));
      line.rateFromCatalog = false;
      line.rateFromBill = true;
    }
    if (!lines.length || lines.some((l) => !l.productId || !l.quantity || l.unitAsk || (!bill && l.rate === null))) return;
    try {
      const preview = await this.returns.previewCustomerReturn(user, this.returnOf(draft, bill));
      if (preview.refusal !== null) {
        draft.problem = preview.refusal;
        return;
      }
      const total = Number(preview.totalValue);
      draft.credit = { total, tax: Math.round((total - Number(preview.taxableValue)) * 100) / 100, noBill: !bill };
    } catch (err) {
      draft.problem = err instanceof Error ? err.message : String(err);
    }
  }

  /**
   * The return the draft asks for. Against a bill, a product's quantity is shared over the bill's lines of it, each up
   * to what it has left, and a price that came from the bill is left to the server, which takes the line's own.
   */
  private returnOf(draft: ReadingDraft, bill: Bill | undefined) {
    const items = activeLines(draft).flatMap((line): ReturnedItem[] => {
      const unit = line.stock?.unit ?? line.unit;
      const item = { productId: line.productId!, ...(unit ? { uom: unit } : {}) };
      if (!bill) return [{ ...item, quantity: stockQuantity(line), unitPrice: stockRate(line) }];
      let need = stockQuantity(line);
      const parts: ReturnedItem[] = [];
      for (const sold of bill.lines) {
        if (sold.productId !== line.productId) continue;
        const take = Math.min(need, Number(sold.remaining));
        if (take <= 0) continue;
        need = Math.round((need - take) * 1000) / 1000;
        parts.push({ ...item, billLineNo: sold.billLineNo, quantity: take, ...(line.rateFromBill ? {} : { unitPrice: stockRate(line) }) });
      }
      if (need > 0) throw new Error(`The invoice no longer has enough of ${line.name} left to return`);
      return parts;
    });
    return {
      shopId: draft.shop.id,
      customerId: draft.customer!.id!,
      ...(bill ? { invoiceId: bill.invoiceId } : {}),
      returnDate: draft.poDate,
      reason: `From photo reading #${draft.readingNumber}`,
      items,
    };
  }

  /**
   * A new product is stocked in one storage location. A warehouse with one (or none) needs no question; with several,
   * the person says which, and the choice's id is the location's code.
   */
  private async newProductLocation(draft: ReadingDraft): Promise<void> {
    const before = draft.asks?.find((a) => a.field === 'location')?.chosen?.id;
    // Which warehouse comes first: its locations are asked about only once it is known.
    const warehouse = draft.asks?.find((a) => a.field === 'warehouse');
    delete draft.asks;
    if (warehouse) draft.asks = [warehouse];
    if (warehouse && !warehouse.chosen) return;
    if (warehouse?.chosen && warehouse.chosen.id !== draft.shop.id) {
      const shop = await this.prisma.shop.findFirst({ where: { id: warehouse.chosen.id }, select: { id: true, shopNumber: true, shopName: true } });
      if (shop) draft.shop = { id: shop.id, number: shop.shopNumber, name: shop.shopName };
    }
    // Goods received always go somewhere; an order only asks where to keep what is new.
    const received = draft.action === 'goods_receipt';
    if (!received && !activeLines(draft).some((l) => l.isNew)) return;
    const locations = await this.prisma.storageLocation.findMany({ where: { shopId: draft.shop.id, isActive: true }, select: { code: true, name: true }, orderBy: { code: 'asc' } });
    if (locations.length === 0) return;
    const options = locations.map((l) => ({ id: l.code, label: l.name ?? l.code }));
    // The only location needs no choosing: it is filled in, and shown.
    const chosen = options.find((o) => o.id === before) ?? (options.length === 1 ? options[0]! : null);
    draft.asks = [...(warehouse ? [warehouse] : []), { field: 'location', label: 'Storage location', question: received ? 'Where should these goods be stored?' : 'Where should the new products be stored?', none: '', options, chosen }];
  }

  /**
   * A bill is for goods on a receipt. An unbilled receipt with exactly these items is billed as it is; otherwise the
   * goods can be received now. Receiving is only filled in by itself when this supplier has no receipt waiting for a
   * bill, here or in another shop of this person: with one waiting, receiving again could count the same goods twice, so
   * the person says.
   */
  private async billAsks(user: RequestUser, draft: ReadingDraft, keep: Keep): Promise<void> {
    draft.problem = null;
    const matching = await this.receipts(draft);
    const mayReceive = Boolean(draft.supplier.id) && user.permissions.includes('goods_receipt:create') && (await this.enabled(user.companyId!, draft.shop.id, 'goods-receipts'));
    const receive: DraftChoice = { id: NEW_RECEIPT, label: 'Receive these goods now (new goods receipt, expiry dates set to the receipt date)' };
    const elsewhere = await this.waitingElsewhere(user, draft);
    const fallback = only(matching) ?? (mayReceive && !matching.length && !elsewhere && (await this.waiting(draft)) === 0 ? receive : null);
    keep(
      {
        field: 'document',
        label: 'Goods receipt',
        question: `Which goods receipt is this bill for?${elsewhere}`,
        none: `No unbilled goods receipt from this supplier has exactly these items and quantities. Receive the goods first, or bill it on the Supplier bills page.${elsewhere}`,
        options: mayReceive ? [...matching, receive] : matching,
      },
      fallback,
    );
    if (draft.supplier.id && draft.reference) {
      const same = await this.prisma.supplierBillHeader.findFirst({
        where: { supplierId: draft.supplier.id, status: { not: SupplierBillStatus.VOID }, supplierInvoiceNumber: { equals: draft.reference, mode: 'insensitive' } },
        select: { billNumber: true },
      });
      if (same) draft.problem = `The supplier's bill number ${draft.reference} is already recorded as ${same.billNumber}.`;
    }
  }

  /** Why the books would refuse this bill against that receipt, said on the draft rather than after approval. */
  private async billProblem(user: RequestUser, draft: ReadingDraft, goodsReceiptId: string): Promise<string | null> {
    try {
      const preview = await this.bills.previewFromGoodsReceipt(user, goodsReceiptId, await this.billFields(draft, goodsReceiptId));
      return preview.overBilling ? `${preview.overBilling.message}. Correct the prices here, or record it on the Supplier bills page.` : null;
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  }

  private async billFields(draft: ReadingDraft, goodsReceiptId: string) {
    const receipt = await this.prisma.goodsReceiptHeader.findUniqueOrThrow({ where: { id: goodsReceiptId }, include: { items: true } });
    // Only where the bill's price differs from what the goods were received at.
    const price = new Map(activeLines(draft).filter((l) => l.productId && l.rate !== null && !l.rateFromCatalog).map((l) => [l.productId!, stockRate(l)]));
    const lineCosts = receipt.items
      .filter((i) => price.has(i.productId) && price.get(i.productId) !== Number(i.purchaseRate))
      .map((i) => ({ grItemId: i.id, unitCost: price.get(i.productId)! }));
    return {
      billDate: draft.poDate,
      ...(draft.reference ? { supplierInvoiceNumber: draft.reference } : {}),
      ...(lineCosts.length ? { lineCosts } : {}),
      remarks: `From photo reading #${draft.readingNumber}`,
    };
  }

  /** The new receipt's needs: a location, and lines that can be received without batch or serial details. */
  private async receiptLines(draft: ReadingDraft, receiving: boolean, keep: Keep): Promise<void> {
    const ids = activeLines(draft).flatMap((l) => (l.productId ? [l.productId] : []));
    const products = new Map((await this.prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, purchasePrice: true, isSerialised: true, expiryTracking: true, isActive: true } })).map((p) => [p.id, p]));
    for (const line of activeLines(draft)) {
      const product = line.productId ? products.get(line.productId) : undefined;
      if (!product) continue;
      if (line.rateFromCatalog) {
        line.rate = null;
        line.rateFromCatalog = false;
      }
      line.problem = product.isActive ? null : 'no longer active: leave it out';
      if (!receiving) continue;
      if (product.isSerialised || product.expiryTracking === 'MANDATORY') line.problem = 'needs serial numbers or a batch and expiry date: receive it on the Goods receipts page';
      else if (line.rate === null) {
        const price = Number(product.purchasePrice);
        if (price > 0) Object.assign(line, { rate: perUnitMoney(price * (line.rateFactor ?? 1)), rateFromCatalog: true });
        else line.problem = 'the price is missing';
      }
    }
    if (!receiving) return;
    const locations = await this.prisma.storageLocation.findMany({ where: { shopId: draft.shop.id, isActive: true }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } });
    const options = locations.map((l) => ({ id: l.id, label: l.name ?? l.code }));
    keep(
      {
        field: 'location',
        label: 'Storage location',
        question: 'Where should the goods be stored?',
        none: 'This warehouse has no storage location. Add one first.',
        options,
      },
      only(options),
    );
  }

  /** Receipts from this supplier still waiting for a bill, draft ones included. */
  private waiting(draft: ReadingDraft): Promise<number> {
    return this.prisma.goodsReceiptHeader.count({ where: { shopId: draft.shop.id, ...this.unbilled(draft) } });
  }

  /** The same in the other shops that this person may act in, in words that go after a sentence. Empty when there are none. */
  private async waitingElsewhere(user: RequestUser, draft: ReadingDraft): Promise<string> {
    const others = accessibleShopIds(user).filter((id) => id !== draft.shop.id);
    if (!draft.supplier.id || !others.length) return '';
    const rows = await this.prisma.goodsReceiptHeader.findMany({
      where: { shopId: { in: others }, ...this.unbilled(draft) },
      select: { grNumber: true, grDate: true, shop: { select: { shopName: true } }, items: { select: { productId: true, quantity: true } } },
      // The same one each time, as the answer stands for the question that names it.
      orderBy: [{ grDate: 'desc' }, { id: 'desc' }],
      take: 30,
    });
    if (!rows.length) return '';
    // One with exactly these goods says more than a later one.
    const want = wanted(draft);
    const { grNumber, grDate, shop } = rows.find(({ items }) => same(received(items), want)) ?? rows[0]!;
    const which = `${grNumber} (${day(grDate)}) in ${shop.shopName}`;
    return ` ${rows.length > 1 ? `${which} and others from this supplier wait` : `${which} from this supplier waits`} for a bill. If the goods are the same, record the bill there and do not receive them again.`;
  }

  private unbilled(draft: ReadingDraft) {
    return {
      status: { in: [DocumentStatus.DRAFT, DocumentStatus.POSTED] },
      supplierName: { equals: draft.supplier.name!, mode: 'insensitive' as const },
      supplierBills: { none: { status: { not: SupplierBillStatus.VOID } } },
    };
  }

  private async enabled(companyId: string, shopId: string, key: 'goods-receipts'): Promise<boolean> {
    return this.modules.assertEnabled(companyId, shopId, key).then(
      () => true,
      () => false,
    );
  }

  private async ordersToDeliver(draft: ReadingDraft): Promise<DraftChoice[]> {
    if (!draft.customer?.id) return [];
    const want = wanted(draft);
    const orders = await this.prisma.salesOrderHeader.findMany({
      where: { customerId: draft.customer.id, shopId: draft.shop.id, status: SalesOrderStatus.CONFIRMED },
      include: { items: { select: { productId: true, quantity: true, shippedQty: true } } },
      orderBy: { orderDate: 'asc' },
      take: 30,
    });
    return orders
      .filter((o) =>
        covers(
          totals(
            o.items,
            (i) => i.productId,
            (i) => Number(i.quantity) - Number(i.shippedQty),
          ),
          want,
        ),
      )
      .map((o) => ({ id: o.id, label: `${o.soNumber} (${day(o.orderDate)})` }));
  }

  private async receipts(draft: ReadingDraft): Promise<DraftChoice[]> {
    if (!draft.supplier.id || !draft.supplier.name) return [];
    const want = wanted(draft);
    const bill = draft.action === 'supplier_bill';
    const receipts = await this.prisma.goodsReceiptHeader.findMany({
      where: {
        shopId: draft.shop.id,
        status: DocumentStatus.POSTED,
        supplierName: { equals: draft.supplier.name, mode: 'insensitive' },
        ...(bill ? { supplierBills: { none: { status: { not: SupplierBillStatus.VOID } } } } : {}),
      },
      include: { items: { select: { productId: true, quantity: true } } },
      orderBy: { grDate: 'desc' },
      take: 30,
    });
    // A bill covers a whole receipt, so it must match it; a return takes back part of one.
    const fits = bill ? same : covers;
    return receipts.filter((r) => fits(received(r.items), want)).map((r) => ({ id: r.id, label: `${r.grNumber} (${day(r.grDate)})` }));
  }

  async customerReturn(user: RequestUser, draft: ReadingDraft, mark: string) {
    // Customer returns take no idempotency key: a re-run finds the one it made by this note of it.
    const made = await this.prisma.customerReturn.findFirst({ where: { shopId: draft.shop.id, remarks: mark }, select: { id: true, returnNumber: true } });
    if (made) return made;
    const document = draft.asks?.find((a) => a.field === 'document')?.chosen?.id;
    // A draft made before a return had to name its bill. Nothing was made, and the task must say so, not "outcome unknown".
    if (!document) throw new PreCommitTaskStepError('This return does not name an invoice. Discard it and make it again.');
    const bill = document === NO_BILL ? undefined : await this.returns.returnableBill(user, document);
    return this.returns.createCustomerReturn(user, { remarks: mark, ...this.returnOf(draft, bill) } as never);
  }

  async deliveryNote(user: RequestUser, draft: ReadingDraft, key: string) {
    const salesOrderId = this.chosen(draft, 'document');
    const order = await this.prisma.salesOrderHeader.findUniqueOrThrow({ where: { id: salesOrderId }, include: { items: true } });
    const items = this.spread(
      activeLines(draft),
      order.items.map((i) => ({ id: i.id, productId: i.productId, left: Number(i.quantity) - Number(i.shippedQty) })),
    ).map((x) => ({ salesOrderItemId: x.id, quantity: x.quantity }));
    return this.deliveryNotes.create(user, { salesOrderId, items, notes: `From photo reading #${draft.readingNumber}`, idempotencyKey: key } as never);
  }

  async supplierReturn(user: RequestUser, draft: ReadingDraft, key: string) {
    const goodsReceiptId = this.chosen(draft, 'document');
    const reasonCode = this.chosen(draft, 'reason') as SupplierReturnReasonCode;
    const receipt = await this.prisma.goodsReceiptHeader.findUniqueOrThrow({ where: { id: goodsReceiptId }, include: { items: true } });
    // A line can take back what was received less what every earlier return that still holds goods took (the count ReturnsService checks).
    const taken = await this.prisma.supplierReturnItem.findMany({
      where: { goodsReceiptItemId: { in: receipt.items.map((i) => i.id) }, header: { status: { in: [ReturnStatus.DRAFT, ReturnStatus.SUBMITTED, ReturnStatus.ACKNOWLEDGED, ReturnStatus.DONE, ReturnStatus.POSTED] } } },
      select: { goodsReceiptItemId: true, quantity: true },
    });
    const reserved = new Map<string, number>();
    for (const t of taken) if (t.goodsReceiptItemId) reserved.set(t.goodsReceiptItemId, (reserved.get(t.goodsReceiptItemId) ?? 0) + Number(t.quantity));
    const items = this.spread(
      activeLines(draft),
      receipt.items.map((i) => ({ id: i.id, productId: i.productId, left: Number(i.quantity) - (reserved.get(i.id) ?? 0) })),
    ).map((x) => ({ goodsReceiptItemId: x.id, returnQty: x.quantity, reasonCode }));
    return this.returns.createSupplierReturn(user, { goodsReceiptId, items, remarks: draft.remarks ?? `From photo reading #${draft.readingNumber}`, idempotencyKey: key } as never);
  }

  /**
   * Step 1 of a supplier bill: the receipt it is for, making it (as a draft) when the goods are not received yet.
   * Posting needs an expiry date on every line; like the Goods receipts page, it starts at the receipt date (products
   * that must carry a real one are refused before this).
   */
  async receiveGoods(user: RequestUser, draft: ReadingDraft, key: string): Promise<{ id: string; grNumber: string | null }> {
    const document = this.chosen(draft, 'document');
    if (document !== NEW_RECEIPT) return { id: document, grNumber: null };
    if (!user.permissions.includes('goods_receipt:create')) throw new ForbiddenException('You do not have permission to receive goods.');
    await this.modules.assertEnabled(user.companyId!, draft.shop.id, 'goods-receipts');
    const storageLocationId = this.chosen(draft, 'location');
    const lines = activeLines(draft);
    const uoms = new Map((await this.prisma.product.findMany({ where: { id: { in: lines.map((l) => l.productId!) } }, select: { id: true, uom: true } })).map((p) => [p.id, p.uom]));
    const receipt = (await this.goodsReceipts.create(user, withRecordFields(draft.recordFields, 'goods-receipts', {
      shopId: draft.shop.id,
      grDate: draft.poDate,
      supplierName: draft.supplier.name!,
      remarks: `From photo reading #${draft.readingNumber}`,
      items: lines.map((l) => ({ productId: l.productId!, quantity: l.quantity!, uom: l.stock ? l.unit! : uoms.get(l.productId!) || 'NOS', purchaseRate: l.rate!, storageLocationId })),
      idempotencyKey: key,
    }) as never)) as { id: string; grNumber: string };
    return { id: receipt.id, grNumber: receipt.grNumber };
  }

  /** Goods received from a typed or photographed list, with no bill: a receipt saved as a draft, posted to stock by its own approval. */
  async receiveList(user: RequestUser, draft: ReadingDraft, made: Array<{ index: number; productId: string }>, key: string): Promise<{ id: string; grNumber: string }> {
    if (!user.permissions.includes('goods_receipt:create')) throw new ForbiddenException('You do not have permission to receive goods.');
    const code = this.chosen(draft, 'location');
    const location = await this.prisma.storageLocation.findFirst({ where: { shopId: draft.shop.id, code, isActive: true }, select: { id: true } });
    if (!location) throw new ConflictException('That storage location is not active any more. Choose another.');
    const lines = activeLines(draft).map((l) => ({ ...l, productId: l.productId ?? made.find((m) => m.index === l.index)?.productId ?? null }));
    const uoms = new Map((await this.prisma.product.findMany({ where: { id: { in: lines.flatMap((l) => (l.productId ? [l.productId] : [])) } }, select: { id: true, uom: true } })).map((p) => [p.id, p.uom]));
    return (await this.goodsReceipts.create(user, withRecordFields(draft.recordFields, 'goods-receipts', {
      shopId: draft.shop.id,
      grDate: draft.poDate,
      supplierName: draft.supplier.name!,
      ...(draft.remarks ? { remarks: draft.remarks } : {}),
      items: lines.map((l) => ({ productId: l.productId!, quantity: l.quantity!, uom: l.stock ? l.unit! : uoms.get(l.productId!) || 'NOS', purchaseRate: l.rate!, storageLocationId: location.id, ...(l.batch ? { batchNumber: l.batch } : {}), ...(l.expiry ? { expiryDate: l.expiry } : {}) })),
      idempotencyKey: key,
    }) as never)) as { id: string; grNumber: string };
  }

  /** Step 2: a receipt made above is posted, which puts the goods into stock. */
  async postReceipt(user: RequestUser, receipt: { id: string; grNumber: string | null }, key: string) {
    if (receipt.grNumber) await this.goodsReceipts.post(user, receipt.id, key);
    return receipt;
  }

  async supplierBill(user: RequestUser, draft: ReadingDraft, goodsReceiptId: string, key: string) {
    return this.bills.createFromGoodsReceipt(user, goodsReceiptId, { ...(await this.billFields(draft, goodsReceiptId)), idempotencyKey: key });
  }

  private chosen(draft: ReadingDraft, field: DraftAsk['field']): string {
    const id = draft.asks?.find((a) => a.field === field)?.chosen?.id;
    if (!id) throw new Error(`The draft has no ${field} chosen`);
    return id;
  }

  /** Shares each line's quantity over the record's rows of the same product. */
  private spread(lines: DraftLine[], rows: Array<{ id: string; productId: string; left: number }>): Array<{ id: string; quantity: number }> {
    const free = rows.map((r) => ({ ...r }));
    const out = new Map<string, number>();
    for (const line of lines) {
      let need = stockQuantity(line);
      for (const row of free) {
        if (need <= 0 || row.productId !== line.productId || row.left <= 0) continue;
        const take = Math.min(need, row.left);
        row.left -= take;
        need -= take;
        out.set(row.id, (out.get(row.id) ?? 0) + take);
      }
      if (need > 0.0001) throw new Error(`The record no longer has enough of ${line.name}`);
    }
    return [...out].map(([id, quantity]) => ({ id, quantity }));
  }
}
