/**
 * Changing a draft purchase order: the saved order in the form of a new one (lib/po-form), and back again only what was changed.
 * What the phone has no field for, such as the shipping amount, stays as it is. Pure rules, tested in
 * purchase-order-edit.test.ts.
 */
import type { OwnAnswers } from '@/lib/company-fields';
import { isSameText } from '@/lib/as-sent';
import type { SameRules } from '@/lib/kit/form-values';
import { sameAnswers } from '@/lib/kit/own-answers';
import { parsePoRemarks, type PoDocumentMeta } from '@/lib/po-document';
import { effectiveTaxPercent, ONE_TIME_SUPPLIER_NAME, purchaseOrderBody, taxPercentForLine, type PoEntry, type PoLineDraft, type PoPlant, type PurchaseOrderCreateBody } from '@/lib/po-form';

export type SavedOrderLine = {
  id: string;
  productId: string;
  lineDescription: string | null;
  lineCategory: string | null;
  currentStock: number;
  minStock: number;
  orderQty: number;
  rate: number;
  /** As it was ordered, when that is not the stock unit: `orderQty` and `rate` are then those of the stock unit. */
  entryUom?: string | null;
  entryQuantity?: number | null;
  entryRate?: number | null;
  /** The line of the quote request that it is for. */
  rfqItemId?: string | null;
  product?: { productCode: string; description: string; uom?: string };
};
export type SavedOrder = {
  poDate: string;
  shopId: string;
  supplier: string;
  supplierId: string | null;
  oneTimeSupplierName: string | null;
  oneTimeSupplierPhone: string | null;
  oneTimeSupplierEmail: string | null;
  rfqId?: string | null;
  remarks: string | null;
  items: readonly SavedOrderLine[];
};

const num = (value: unknown): number => (Number.isFinite(Number(value)) ? Number(value) : 0);
/** The product that the server books a line without a product against, one for each shop. */
const PLACEHOLDER = 'Service line (PO)';

/**
 * A line without a product: what it is stands in its own description. It is known by the product it is booked against, and not by its
 * category alone, which a real product can have too.
 */
export function isServiceLine({ product, lineCategory }: Pick<SavedOrderLine, 'product' | 'lineCategory'>): boolean {
  if (!product) return false;
  return product.description === PLACEHOLDER || (product.productCode.startsWith('SVC-') && lineCategory?.trim().toLowerCase() === 'service');
}

/** The GST of an older order that has one percent for the whole of it. */
const wholePercent = ({ cgstPercent, sgstPercent, taxPercent }: PoDocumentMeta) => num(cgstPercent) + num(sgstPercent) || num(taxPercent);

function savedLine(item: SavedOrderLine, index: number, document: PoDocumentMeta): PoLineDraft {
  const isService = isServiceLine(item);
  const { id, productId, product, lineDescription, lineCategory, currentStock, minStock, entryUom, entryQuantity, entryRate, rfqItemId } = item;
  const taxPercent = document.lineItemTaxes?.length ? taxPercentForLine(document.lineItemTaxes, item, index) : wholePercent(document);
  return {
    key: id || `saved-${index}`,
    ...(isService ? {} : { productId }),
    label: isService || !product ? (isService ? 'Service line' : (lineDescription ?? 'Item')) : `${product.productCode} — ${product.description}`,
    lineDescription: lineDescription ?? (isService ? '' : (product?.description ?? '')),
    lineCategory: isService ? 'Service' : (lineCategory ?? ''),
    currentStock: num(currentStock),
    minStock: num(minStock),
    orderQty: String(num(entryUom ? entryQuantity : item.orderQty)),
    // The product that a service is booked against has a unit of its own, which says nothing of the service.
    uom: entryUom ?? (isService ? '' : (product?.uom ?? '')),
    ...(entryUom ? { isOtherUnit: true } : {}),
    rate: String(num(entryUom ? entryRate : item.rate)),
    taxPercent: taxPercent > 0 ? String(taxPercent) : '',
    nonTaxable: false,
    ...(rfqItemId ? { rfqItemId } : {}),
  };
}

/** The saved order in the form. `own`: what it holds of the company's fields (lib/kit/own-answers). */
export function purchaseOrderEntry(po: SavedOrder, own: OwnAnswers): PoEntry {
  const { humanRemarks, document } = parsePoRemarks(po.remarks);
  const { oneTimeSupplierName, oneTimeSupplierPhone, oneTimeSupplierEmail } = po;
  return {
    shopId: po.shopId,
    poDate: po.poDate.slice(0, 10),
    poType: oneTimeSupplierName ? 'ONE_TIME' : 'DIRECT',
    supplier: oneTimeSupplierName || !po.supplier ? null : { id: po.supplierId ?? '', supplierName: po.supplier },
    oneTime: { name: oneTimeSupplierName ?? '', phone: oneTimeSupplierPhone ?? '', email: oneTimeSupplierEmail ?? '' },
    deliveryAddress: document.shipToAddress ?? '',
    paymentTerms: document.paymentTerms ?? '',
    requisitioner: document.requisitioner ?? '',
    department: document.department ?? '',
    shipVia: document.shipVia ?? '',
    fob: document.fob ?? '',
    shippingTerms: document.shippingTerms ?? '',
    useManualPoNumber: false,
    poNumber: '',
    remarks: humanRemarks,
    lines: po.items.map((item, index) => savedLine(item, index, document)),
    // That of the order, and not the company's setting of today.
    pricesIncludeTax: document.pricesIncludeTax === true,
    rfqId: po.rfqId ?? null,
    own,
  };
}

export type PurchaseOrderPatch = Partial<Omit<PurchaseOrderCreateBody, 'oneTimeSupplierName' | 'oneTimeSupplierEmail'>> & { oneTimeSupplierName?: string | null; oneTimeSupplierEmail?: string | null };

/** What the server keeps as one text: the remarks, with the document fields and the GST of each line in them. */
const IN_REMARKS: readonly (keyof PoEntry)[] = ['remarks', 'lines', 'shopId', 'deliveryAddress', 'paymentTerms', 'requisitioner', 'department', 'shipVia', 'fob', 'shippingTerms'];
/** What the printed order says of the plant the goods go to. */
const OF_THE_PLANT = { shipToName: undefined, shipToCompany: undefined, shipToCityStateZip: undefined, shipToPhone: undefined, contactName: undefined, contactPhone: undefined, contactEmail: undefined };

function supplierPatch(po: SavedOrder, { poType, oneTime, supplier }: PoEntry): PurchaseOrderPatch {
  if (poType === 'ONE_TIME') return { supplier: ONE_TIME_SUPPLIER_NAME, oneTimeSupplierName: oneTime.name.trim(), oneTimeSupplierPhone: oneTime.phone.trim(), oneTimeSupplierEmail: oneTime.email.trim() || null };
  return { supplier: supplier?.supplierName ?? '', ...(supplier?.id ? { supplierId: supplier.id } : {}), ...(po.oneTimeSupplierName ? { oneTimeSupplierName: null } : {}) };
}

/**
 * What a change sends: only what was typed. All lines go as soon as one is another one, and then the remarks go too, as the GST of
 * the lines stands in them. `plant`: where the goods go, when that is another one now.
 */
export function purchaseOrderPatch(po: SavedOrder, typed: Partial<PoEntry>, values: PoEntry, plant: PoPlant | null): PurchaseOrderPatch {
  const isMoved = 'shopId' in typed;
  // The server looks at the lines of an order from a quote at each change, and takes those that are not sent in the stock unit: 24 pieces for 2 boxes.
  const sendsLines = 'lines' in typed || (Boolean(po.rfqId) && po.items.some(({ entryUom }) => entryUom));
  const { document } = parsePoRemarks(po.remarks);
  const { shopId, poDate, remarks, items } = purchaseOrderBody(values, isMoved ? plant : null, isMoved ? { ...document, ...OF_THE_PLANT } : document);
  return {
    ...(isMoved ? { shopId } : {}),
    ...('poDate' in typed ? { poDate } : {}),
    ...('supplier' in typed || 'oneTime' in typed || 'poType' in typed ? supplierPatch(po, values) : {}),
    ...(sendsLines ? { items } : {}),
    ...(IN_REMARKS.some((name) => name in typed) ? { remarks } : {}),
  };
}

/** Two lists of lines with the same in them, whatever their order: each save gives the lines new ids, and the server sends them in no fixed order. */
const sameSet = (write: (line: PoLineDraft) => unknown[]) => (one: readonly PoLineDraft[], other: readonly PoLineDraft[]): boolean => {
  const written = (lines: readonly PoLineDraft[]) => JSON.stringify(lines.map((line) => JSON.stringify(write(line))).sort());
  return one.length === other.length && written(one) === written(other);
};
const unitOf = ({ isOtherUnit, uom }: PoLineDraft) => (isOtherUnit ? uom : '');
/** As it is written, letter by letter: this is also asked while somebody types a number. */
const sameLines = sameSet((line) => [line.productId ?? '', line.rfqItemId ?? '', line.lineDescription, line.lineCategory, line.orderQty, unitOf(line), line.rate, line.taxPercent]);
/** As the server keeps it. */
const alikeLines = sameSet((line) => [line.productId ?? '', line.rfqItemId ?? '', line.lineDescription.trim(), line.lineCategory.trim() || (line.productId ? '' : 'Service'), num(line.orderQty), unitOf(line), num(line.rate), effectiveTaxPercent(line)]);

type Supplier = NonNullable<PoEntry['supplier']>;
const sameSupplier = (one: Supplier, other: Supplier) => (one.id || other.id ? one.id === other.id : one.supplierName === other.supplierName);

/** For `same` of the form. */
export const PO_SAME: SameRules<PoEntry> = { lines: sameLines, supplier: (one, other) => one !== null && other !== null && sameSupplier(one, other), own: sameAnswers };
/** What counts as saved after a lost answer (lib/as-sent). */
export const PO_ALIKE: SameRules<PoEntry> = {
  lines: alikeLines, own: sameAnswers, remarks: isSameText, deliveryAddress: isSameText, requisitioner: isSameText,
  oneTime: (one, other) => isSameText(one.name.replace(/\s+/g, ' '), other.name) && isSameText(one.phone, other.phone) && isSameText(one.email, other.email),
};
export const PO_LABELS: Record<keyof PoEntry, string> = {
  shopId: 'Delivery Plant', poDate: 'PO Date', poType: 'PO Type', supplier: 'Supplier', oneTime: 'One-time supplier', deliveryAddress: 'Delivery address', paymentTerms: 'Payment Terms', requisitioner: 'Requested By',
  department: 'Department', shipVia: 'Ship via', fob: 'F.O.B.', shippingTerms: 'Shipping terms', useManualPoNumber: 'PO number', poNumber: 'PO number', remarks: 'Remarks', lines: 'Line Items', pricesIncludeTax: 'Rates with GST', rfqId: 'Quote request', own: 'Additional fields',
};
