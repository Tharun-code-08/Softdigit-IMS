/**
 * The purchase order form, as on the web (apps/web/src/pages/PurchaseOrdersPage.tsx): the same fields, line columns,
 * GST rules and totals. The phone works the amounts out itself, as the web does, so what a person sees before saving is
 * what the web would show. Pure, tested in po-form.test.ts.
 */
import type { OwnAnswers } from '@/lib/company-fields';
import type { FieldErrors } from '@/lib/errors';
import { encodePoRemarks, parsePoRemarks, type PoDocumentMeta } from '@/lib/po-document';
import { addQuantity } from '@/lib/scan-add';
import { isEmail } from '@/lib/supplier-form';

export const PAYMENT_TERMS = ['Immediate', 'Net 15', 'Net 30', 'Net 45', 'Net 60'] as const;
export const DEFAULT_PAYMENT_TERMS = 'Net 30';

export const DEPARTMENT_OPTIONS = ['Procurement', 'IT', 'Operations', 'Warehouse', 'Sales', 'Finance'] as const;

/** Values are what is stored (and printed on the order); labels are what the pickers show. */
export const SHIP_VIA_OPTIONS = [
  { value: 'FedEx — Standard / Priority / Overnight', label: 'FedEx' },
  { value: 'UPS — Ground / 2-Day / Next Day Air', label: 'UPS' },
  { value: 'DHL — Domestic & international express', label: 'DHL' },
  { value: 'USPS — Priority Mail / First Class', label: 'USPS' },
  { value: 'Freight / LTL — Bulk shipments', label: 'Freight / LTL' },
  { value: "Vendor's carrier — Seller arranges", label: "Vendor's carrier" },
  { value: "Buyer's carrier — Buyer arranges", label: "Buyer's carrier" },
  { value: 'Hand carry / Pickup — Collected in person', label: 'Hand carry / Pickup' },
] as const;

export const FOB_OPTIONS = [
  { value: 'FOB Origin — Buyer owns from seller dock', label: 'Yours when sent' },
  { value: 'FOB Destination — Seller risk until delivery', label: 'Yours on arrival' },
  { value: 'FOB Origin, Freight Prepaid', label: 'Yours when sent, seller pays the freight' },
  { value: 'FOB Origin, Freight Collect', label: 'Yours when sent, you pay the freight' },
  { value: 'FOB Destination, Freight Prepaid', label: 'Yours on arrival, seller pays the freight' },
  { value: 'FOB Destination, Freight Collect', label: 'Yours on arrival, you pay the freight' },
] as const;

/** The delivery terms of a saved order in the words of the form. What the website has typed otherwise stays as it is. */
export const deliveryTermsText = (saved: string | undefined): string | undefined => FOB_OPTIONS.find(({ value }) => value === saved)?.label ?? saved;

export const SHIPPING_TERMS_OPTIONS = [
  { value: 'Prepaid — Seller pays freight', label: 'Prepaid' },
  { value: 'Collect — Buyer pays on delivery', label: 'Collect' },
  { value: 'Prepaid & Add — Seller pays, invoices buyer', label: 'Prepaid & Add' },
  { value: 'Third Party — Billed to third party', label: 'Third party' },
  { value: 'No Charge — Free shipping', label: 'No charge' },
  { value: 'CIF — Cost, Insurance & Freight', label: 'CIF' },
  { value: 'EXW — Ex Works', label: 'EXW (Ex Works)' },
  { value: 'DAP — Delivered at Place', label: 'DAP' },
] as const;

export const PO_TYPES = [
  { value: 'DIRECT', label: 'Saved supplier' },
  { value: 'ONE_TIME', label: 'One-time supplier' },
] as const;
export type PoType = (typeof PO_TYPES)[number]['value'];

/** The company's one "One Time Supplier" record (the server makes it on first use). */
export const ONE_TIME_SUPPLIER_NAME = 'One Time Supplier';

const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/** One line of the order as typed. Numbers stay text while typing. */
export type PoLineDraft = {
  key: string;
  productId?: string;
  /** What shows as the line's title: the product's code and name, or "Service". */
  label: string;
  /** Shown as "Description" and sent with the line. */
  lineDescription: string;
  lineCategory: string;
  /** What the delivery plant holds now, and its minimum (read only). */
  currentStock: number;
  minStock: number;
  orderQty: string;
  uom: string;
  /** A saved line that was ordered in another unit than the stock unit: the quantity and the rate are in `uom` (2 BOX at 600, not 24 at 50). */
  isOtherUnit?: boolean;
  rate: string;
  /** Empty is "not set" (0). */
  taxPercent: string;
  /** A non-taxable product's GST is fixed at 0. */
  nonTaxable: boolean;
  /** Filled in because it is low (lib/order-seed): what was on its way then, and that with the stock. */
  onTheWay?: number;
  seen?: number;
  /** From a supplier's quote: the line of the quote request, and how much of it can still be ordered from this quote. */
  rfqItemId?: string;
  most?: number;
};

export type PoProduct = {
  id: string;
  productCode: string;
  description: string;
  uom: string;
  category: string;
  purchasePrice: number;
  gstRate?: number;
  effectiveGstRate?: number;
  taxPreference?: string | null;
  currentStock?: number;
  stockByShop?: Record<string, number>;
  plants?: Array<{ shopId: string; minStockLevel: number }>;
};

/**
 * A product added to the order, filled in as the web does: the plant's stock and minimum, the quantity still needed
 * to reach the minimum (else 1), the purchase price, and the product's own GST (0 and fixed when non-taxable).
 */
export function lineFromProduct(product: PoProduct, plantId: string, key: string): PoLineDraft {
  const stock = (plantId ? product.stockByShop?.[plantId] : undefined) ?? product.currentStock ?? 0;
  const minStock = product.plants?.find((p) => p.shopId === plantId)?.minStockLevel ?? 0;
  const suggested = Math.max(0, minStock - stock);
  const nonTaxable = product.taxPreference === 'NON_TAXABLE';
  const gst = num(product.effectiveGstRate ?? product.gstRate);
  return {
    key,
    productId: product.id,
    label: `${product.productCode} — ${product.description}`,
    lineDescription: product.description,
    lineCategory: product.category ?? '',
    currentStock: stock,
    minStock,
    orderQty: String(suggested > 0 ? suggested : 1),
    uom: product.uom ?? '',
    rate: product.purchasePrice > 0 ? String(product.purchasePrice) : '',
    taxPercent: nonTaxable ? '0' : gst > 0 ? String(gst) : '',
    nonTaxable,
  };
}

/** "Stock 2 · minimum 10 · 20 on the way", over the fields of a line. Nothing for a service. */
export const lineStockText = ({ productId, currentStock, minStock, onTheWay = 0 }: Pick<PoLineDraft, 'productId' | 'currentStock' | 'minStock' | 'onTheWay'>): string | null =>
  (productId ? [`Stock ${currentStock}`, minStock > 0 ? `minimum ${minStock}` : null, onTheWay > 0 ? `${onTheWay} on the way` : null].filter(Boolean).join(' · ') : null);

/** The line without what was seen of it: whoever orders all the same has looked. */
export const unseenLine = ({ seen: _seen, onTheWay: _onTheWay, ...line }: PoLineDraft): PoLineDraft => line;
/** The lines of an order from a quote with how much of each can be ordered now. What is not in `left` is ordered already. */
export const withMost = (lines: readonly PoLineDraft[], left: ReadonlyMap<string, number>): PoLineDraft[] => lines.map((line) => ({ ...line, most: left.get(line.rfqItemId ?? '') ?? 0 }));

/** A line for a service (no product): a description, a quantity, a rate and a GST %. */
export function serviceLine(key: string): PoLineDraft {
  return { key, label: 'Service', lineDescription: '', lineCategory: 'Service', currentStock: 0, minStock: 0, orderQty: '1', uom: '', rate: '', taxPercent: '', nonTaxable: false };
}

/** The tax % that counts for a line: 0 for a non-taxable product, else what is typed (never negative). */
export function effectiveTaxPercent(line: Pick<PoLineDraft, 'taxPercent' | 'nonTaxable'>): number {
  return line.nonTaxable ? 0 : Math.max(0, num(line.taxPercent));
}

/**
 * One line's amounts. With MRP pricing (`pricesIncludeTax`) the rate includes GST: the line total is quantity × rate
 * and the subtotal and tax are worked back out of it. Otherwise GST is added on top. Same as the web.
 */
export function lineAmounts(line: Pick<PoLineDraft, 'orderQty' | 'rate' | 'taxPercent' | 'nonTaxable'>, pricesIncludeTax = false) {
  const amount = num(line.orderQty) * num(line.rate);
  const taxPercent = effectiveTaxPercent(line);
  if (pricesIncludeTax) {
    const subtotal = Math.round((amount / (1 + taxPercent / 100)) * 100) / 100;
    return { subtotal, taxPercent, taxAmount: Math.round((amount - subtotal) * 100) / 100, lineTotal: amount };
  }
  const taxAmount = amount * (taxPercent / 100);
  return { subtotal: amount, taxPercent, taxAmount, lineTotal: amount + taxAmount };
}

/** "Before GST", "GST" and "Total" of the whole order. */
export function orderTotals(lines: PoLineDraft[], pricesIncludeTax = false) {
  return lines.reduce(
    (sum, line) => {
      const row = lineAmounts(line, pricesIncludeTax);
      return { subtotal: sum.subtotal + row.subtotal, taxTotal: sum.taxTotal + row.taxAmount, grandTotal: sum.grandTotal + row.lineTotal };
    },
    { subtotal: 0, taxTotal: 0, grandTotal: 0 },
  );
}

/** PO date: required, and not in the future (the web refuses a future date). `today` is YYYY-MM-DD. */
export function poDateProblem(date: string, today: string): string | null {
  if (!date.trim()) return 'Choose a date';
  if (date > today) return 'The order date cannot be in the future';
  return null;
}

const MOBILE = /^\+?[0-9(][0-9\s\-()]*$/;

export type OneTimeSupplier = { name: string; phone: string; email: string };
/** A one-time supplier: name and mobile number required, email optional (the server checks the same). What is wrong, by field. */
export function oneTimeSupplierProblems(details: OneTimeSupplier): Partial<OneTimeSupplier> {
  const name = details.name.trim();
  const phone = details.phone.trim();
  const email = details.email.trim();
  const digits = phone.replace(/[^0-9]/g, '').length;
  const ofPhone = !phone ? 'Enter the one-time supplier’s mobile number' : !MOBILE.test(phone) ? 'Only digits, spaces, dashes and a leading +' : digits < 7 || digits > 15 ? 'A mobile number has 7 to 15 digits' : null;
  return {
    ...(!name ? { name: 'Enter the one-time supplier’s name' } : name.length > 120 ? { name: 'At most 120 characters' } : {}),
    ...(ofPhone ? { phone: ofPhone } : {}),
    ...(email && (email.length > 254 || !isEmail(email)) ? { email: 'Not a valid email address' } : {}),
  };
}

/** How many decimals a quantity can have. A guest house orders in finer parts. */
export const quantityPlaces = (isGuestHouse: boolean): number => (isGuestHouse ? 4 : 3);
const decimalsOf = (value: number) => (String(value).split('.')[1] ?? '').length;

/** What is wrong in the lines, all of it at once, for their marks. */
export function poLineProblems(lines: readonly PoLineDraft[], places = quantityPlaces(false)): FieldErrors {
  return Object.fromEntries(lines.flatMap((line, index) => {
    const quantity = num(line.orderQty);
    const tax = line.taxPercent.trim();
    const found: [string, string | false][] = [
      ['lineDescription', !line.productId && !line.lineDescription.trim() && 'Say what it is for'],
      ['orderQty', !(quantity > 0) ? 'Must be more than 0' : decimalsOf(quantity) > places ? `Use at most ${places} decimals` : line.most !== undefined && quantity > line.most && `Only ${line.most} can be ordered from this quote`],
      ['rate', !(num(line.rate) > 0) && 'Must be more than 0'],
      ['taxPercent', tax !== '' && !(Number(tax) >= 0 && Number(tax) <= 100) && 'Between 0 and 100'],
    ];
    return found.flatMap(([field, said]) => (said ? [[`lines.${index}.${field}`, said]] : []));
  }));
}

export type PoFormValues = {
  shopId: string;
  poDate: string;
  poType: PoType;
  /** Without an id on an older order that only holds the name. */
  supplier: { id: string; supplierName: string } | null;
  oneTime: OneTimeSupplier;
  deliveryAddress: string;
  paymentTerms: string;
  requisitioner: string;
  department: string;
  shipVia: string;
  fob: string;
  shippingTerms: string;
  useManualPoNumber: boolean;
  poNumber: string;
  remarks: string;
  lines: PoLineDraft[];
  /** MRP pricing: the company's setting when the order is made. */
  pricesIncludeTax?: boolean;
  /** The quote request it is made from. Each of its lines then names that of the request (`rfqItemId`). */
  rfqId?: string | null;
};

/** The page of the form, with the company's own fields. */
export type PoEntry = PoFormValues & { own: OwnAnswers };

/** `address`: of the delivery plant, where the goods go unless somebody writes another one. */
export const emptyPurchaseOrder = ({ shopId, today, requisitioner, address = '' }: { shopId: string; today: string; requisitioner: string; address?: string }): PoEntry => ({
  shopId,
  poDate: today,
  poType: 'DIRECT',
  supplier: null,
  oneTime: { name: '', phone: '', email: '' },
  deliveryAddress: address,
  paymentTerms: DEFAULT_PAYMENT_TERMS,
  requisitioner,
  department: '',
  shipVia: '',
  fob: '',
  shippingTerms: '',
  useManualPoNumber: false,
  poNumber: '',
  remarks: '',
  lines: [],
  rfqId: null,
  own: {},
});
/** The plant, the day and the terms alone are not worth keeping. */
export const isEmptyPurchaseOrder = ({ supplier, oneTime, lines, poNumber, remarks, own }: PoEntry): boolean =>
  supplier === null && lines.length === 0 && Object.keys(own).length === 0 && ![oneTime.name, oneTime.phone, oneTime.email, poNumber, remarks].some((text) => text.trim());

/** What the delivery plant gives the printed order (the web's "ship to"): its name, address and contact. */
export type PoPlant = { shopName: string; address?: string | null; contactPerson?: string | null; mobile?: string | null; email?: string | null };

/** An older order has one GST for the whole of it, as percents or as an amount. Each line has its own now. */
const WHOLE_ORDER_GST = { taxPercent: undefined, cgstPercent: undefined, sgstPercent: undefined, taxAmount: undefined };

/**
 * The order's document fields, as the web writes them into `remarks`. `before`: those of the saved order that is changed. What the
 * form has no field for, such as the shipping amount or the details of the buyer, stays as it was.
 */
export function documentFromForm(values: PoFormValues, plant?: PoPlant | null, before: PoDocumentMeta = {}): PoDocumentMeta {
  const lineItemTaxes = values.lines
    .map((line, lineIndex) => ({
      lineIndex,
      ...(line.productId ? { productId: line.productId } : {}),
      ...(!line.productId && line.lineDescription.trim() ? { lineDescription: line.lineDescription.trim() } : {}),
      taxPercent: effectiveTaxPercent(line),
    }))
    .filter((entry) => entry.productId || entry.lineDescription);
  const shipToAddress = values.deliveryAddress.trim() || plant?.address?.trim() || '';
  // An amount for the whole order cannot be shared out between the lines: it stays until somebody gives a line its GST.
  const keepsAmount = num(before.taxAmount) > 0 && !before.lineItemTaxes?.length && lineItemTaxes.every(({ taxPercent }) => taxPercent === 0);
  return {
    ...before,
    ...(keepsAmount ? {} : WHOLE_ORDER_GST),
    requisitioner: values.requisitioner.trim() || undefined,
    department: values.department.trim() || undefined,
    paymentTerms: values.paymentTerms.trim() || undefined,
    shipVia: values.shipVia || undefined,
    fob: values.fob || undefined,
    shippingTerms: values.shippingTerms || undefined,
    lineItemTaxes: lineItemTaxes.length && !keepsAmount ? lineItemTaxes : undefined,
    pricesIncludeTax: values.pricesIncludeTax ? true : undefined,
    ...(plant
      ? {
          shipToName: plant.contactPerson ?? undefined,
          shipToCompany: plant.shopName,
          shipToAddress,
          shipToPhone: plant.mobile ?? undefined,
          contactName: plant.contactPerson ?? undefined,
          contactPhone: plant.mobile ?? undefined,
          contactEmail: plant.email ?? undefined,
        }
      : { shipToAddress: shipToAddress || undefined }),
  };
}

/** What PoLinesEditor can mark in a line, in the server's words (`lines` of hooks/use-create-form). */
export const PO_LINE_MARKS = ['productId', 'lineDescription', 'lineCategory', 'orderQty', 'uom', 'rate', 'taxPercent'] as const;

export type PurchaseOrderCreateBody = {
  shopId: string;
  poDate: string;
  poNumber?: string;
  supplier: string;
  supplierId?: string;
  oneTimeSupplierName?: string;
  oneTimeSupplierPhone?: string;
  oneTimeSupplierEmail?: string;
  rfqId?: string;
  remarks: string;
  items: { productId?: string; lineDescription?: string; lineCategory?: string; orderQty: number; rate: number; uom?: string; rfqItemId?: string }[];
};

/** The body for `POST /purchase-orders`: the same the web sends. `before`: as in documentFromForm. */
export function purchaseOrderBody(values: PoFormValues, plant?: PoPlant | null, before?: PoDocumentMeta): PurchaseOrderCreateBody {
  const oneTime = values.poType === 'ONE_TIME';
  return {
    shopId: values.shopId,
    poDate: values.poDate,
    ...(values.useManualPoNumber && values.poNumber.trim() ? { poNumber: values.poNumber.trim() } : {}),
    supplier: oneTime ? ONE_TIME_SUPPLIER_NAME : (values.supplier?.supplierName ?? ''),
    ...(!oneTime && values.supplier?.id ? { supplierId: values.supplier.id } : {}),
    ...(oneTime
      ? {
          oneTimeSupplierName: values.oneTime.name.trim(),
          oneTimeSupplierPhone: values.oneTime.phone.trim(),
          ...(values.oneTime.email.trim() ? { oneTimeSupplierEmail: values.oneTime.email.trim() } : {}),
        }
      : {}),
    ...(values.rfqId ? { rfqId: values.rfqId } : {}),
    remarks: encodePoRemarks(values.remarks, documentFromForm(values, plant, before)),
    items: values.lines.map((line) => {
      const hasProduct = Boolean(line.productId);
      const description = line.lineDescription.trim();
      return {
        ...(hasProduct ? { productId: line.productId } : {}),
        ...(description ? { lineDescription: description } : {}),
        ...(line.lineCategory.trim() || (!hasProduct && description) ? { lineCategory: line.lineCategory.trim() || 'Service' } : {}),
        orderQty: num(line.orderQty),
        rate: num(line.rate),
        ...(hasProduct && line.uom.trim() ? { uom: line.uom.trim() } : {}),
        ...(line.rfqItemId ? { rfqItemId: line.rfqItemId } : {}),
      };
    }),
  };
}

/** What is missing or wrong, all of it at once, by the fields of the form. `today`: of the company, as YYYY-MM-DD. `places`: `quantityPlaces`. */
export function purchaseOrderProblems(values: PoFormValues, { today, places }: { today: string; places?: number }): FieldErrors {
  const date = poDateProblem(values.poDate, today);
  const ofOneTime = values.poType === 'ONE_TIME' ? oneTimeSupplierProblems(values.oneTime) : {};
  return {
    ...(values.shopId ? {} : { shopId: 'Choose the shop' }),
    ...(values.poType === 'ONE_TIME' || values.supplier ? {} : { supplier: 'Choose the supplier' }),
    ...Object.fromEntries(Object.entries(ofOneTime).map(([field, said]) => [`oneTime.${field}`, said])),
    ...(date ? { poDate: date } : {}),
    ...(values.useManualPoNumber && !values.poNumber.trim() ? { poNumber: 'Enter the PO number, or switch to an automatic number' } : {}),
    ...(values.lines.length > 0 ? poLineProblems(values.lines, places) : { lines: 'Add at least one item' }),
  };
}

/** What "Save and send" needs besides, as the order goes out by email. `email`: of the chosen supplier; left out while it is not known, as the server says it too. */
export function sendProblems({ poType, oneTime }: PoFormValues, email: string | null | undefined): FieldErrors {
  if (poType === 'ONE_TIME') return oneTime.email.trim() ? {} : { 'oneTime.email': 'Add the one-time supplier’s email to send them the purchase order' };
  return email === undefined || email?.trim() ? {} : { supplier: 'Add an email address to the supplier before sending' };
}

/** The server's names of its fields that the form calls something else. */
export const PO_NAMES = { items: 'lines', supplierId: 'supplier', oneTimeSupplierName: 'oneTime.name', oneTimeSupplierPhone: 'oneTime.phone', oneTimeSupplierEmail: 'oneTime.email', customFields: 'own' };

// ---------------------------------------------------------------- a saved order

type LineRef = { productId?: string | null; lineDescription?: string | null };

/**
 * The GST % saved for one line. Entries are matched by position first (so the same product on two lines keeps two
 * rates), then by product, or by description for a service line (older orders stored the product only).
 */
export function taxPercentForLine(lineItemTaxes: PoDocumentMeta['lineItemTaxes'], line: LineRef, lineIndex: number): number {
  if (!lineItemTaxes?.length) return 0;
  const same = (entry: NonNullable<PoDocumentMeta['lineItemTaxes']>[number]) =>
    entry.productId ? entry.productId === line.productId : Boolean(entry.lineDescription) && entry.lineDescription === (line.lineDescription ?? '').trim();
  const row = lineItemTaxes.find((t) => t.lineIndex === lineIndex && same(t)) ?? lineItemTaxes.find(same);
  return row ? num(row.taxPercent) : 0;
}

type SavedLine = { productId?: string | null; lineDescription?: string | null; orderQty: number; rate: number; lineValue?: number | null };

/** The legacy whole-order GST of older orders: CGST and SGST (or one rate split in two). */
function legacyGst(subtotal: number, doc: PoDocumentMeta): number {
  const cgstPct = num(doc.cgstPercent);
  const sgstPct = num(doc.sgstPercent);
  const taxPct = num(doc.taxPercent);
  let cgst = subtotal * (cgstPct / 100);
  let sgst = subtotal * (sgstPct / 100);
  if (taxPct > 0 && cgst === 0 && sgst === 0) {
    cgst = subtotal * (taxPct / 200);
    sgst = subtotal * (taxPct / 200);
  }
  return cgst + sgst;
}

/**
 * A saved order's sum before GST, its GST, shipping and total, worked out as the web does from the
 * lines and the document stored in its remarks. Never less than the total the server holds.
 */
export function savedOrderTotals(items: SavedLine[], document: PoDocumentMeta, serverTotal?: number | null) {
  const inclusive = document.pricesIncludeTax === true;
  const lineValue = (item: SavedLine) => (Number.isFinite(Number(item.lineValue)) && item.lineValue != null ? Number(item.lineValue) : num(item.orderQty) * num(item.rate));
  const lineAmountsSum = items.reduce((sum, item) => sum + lineValue(item), 0);
  let subtotal = lineAmountsSum;
  let taxTotal = 0;
  if (document.lineItemTaxes?.length) {
    taxTotal = items.reduce((sum, item, index) => sum + lineAmounts({ orderQty: String(item.orderQty), rate: String(item.rate), taxPercent: String(taxPercentForLine(document.lineItemTaxes, item, index)), nonTaxable: false }, inclusive).taxAmount, 0);
    if (inclusive) subtotal = lineAmountsSum - taxTotal;
  } else {
    const legacy = legacyGst(subtotal, document);
    if (inclusive && legacy > 0 && subtotal > 0) {
      const rate = legacy / subtotal;
      taxTotal = Math.round((subtotal - subtotal / (1 + rate)) * 100) / 100;
      subtotal -= taxTotal;
    } else {
      taxTotal = legacy > 0 ? legacy : Math.max(0, num(document.taxAmount));
    }
  }
  const shippingAmount = Math.max(0, num(document.shippingAmount));
  return { subtotal, taxTotal, shippingAmount, grossTotal: Math.max(subtotal + taxTotal + shippingAmount, num(serverTotal)) };
}

type ProgressRow = { productId: string; productCode?: string; orderedQty: number; receivedQty: number };
/**
 * How much of each product has come. The server sends a row for each line of the order, and `receivedQty` of each is what came of the
 * product on all its lines: so the lines of a product are added up, and what came of it is counted once.
 */
export function cameByProduct(rows: readonly ProgressRow[]): { productId: string; productCode?: string; ordered: number; received: number; toCome: number }[] {
  const ordered = new Map<string, number>();
  for (const { productId, orderedQty } of rows) ordered.set(productId, addQuantity(ordered.get(productId) ?? 0, Number(orderedQty)));
  return [...ordered].map(([productId, quantity]) => {
    const { productCode, receivedQty } = rows.find((row) => row.productId === productId)!;
    return { productId, productCode, ordered: quantity, received: Number(receivedQty), toCome: Math.max(0, addQuantity(quantity, -Number(receivedQty))) };
  });
}

// ---------------------------------------------------------------- a draft kept on the phone

const text = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);

/** A saved line, from this form or from the earlier one (quantity, unit price, no description or tax). */
function restoreLine(raw: unknown, index: number): PoLineDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const l = raw as Record<string, unknown>;
  const key = text(l.key, `restored-${index}`);
  if ('orderQty' in l) {
    return {
      key,
      productId: typeof l.productId === 'string' && l.productId ? l.productId : undefined,
      label: text(l.label, 'Item'),
      lineDescription: text(l.lineDescription),
      lineCategory: text(l.lineCategory),
      currentStock: num(l.currentStock),
      minStock: num(l.minStock),
      orderQty: text(l.orderQty, '1'),
      uom: text(l.uom),
      ...(l.isOtherUnit === true ? { isOtherUnit: true } : {}),
      rate: text(l.rate),
      taxPercent: text(l.taxPercent),
      nonTaxable: Boolean(l.nonTaxable),
      ...(typeof l.onTheWay === 'number' ? { onTheWay: l.onTheWay } : {}),
      ...(typeof l.seen === 'number' ? { seen: l.seen } : {}),
      ...(typeof l.rfqItemId === 'string' ? { rfqItemId: l.rfqItemId } : {}),
      ...(typeof l.most === 'number' ? { most: l.most } : {}),
    };
  }
  // The earlier form: "CODE — Name", a quantity, and the typed price or the product's usual one.
  const label = text(l.label, 'Item');
  return {
    key,
    productId: typeof l.productId === 'string' && l.productId ? l.productId : undefined,
    label,
    lineDescription: label.includes(' — ') ? label.slice(label.indexOf(' — ') + 3) : label,
    lineCategory: '',
    currentStock: 0,
    minStock: 0,
    orderQty: text(l.quantity, '1'),
    uom: text(l.uom),
    rate: text(l.unitPrice) || text(l.defaultPrice),
    taxPercent: '',
    nonTaxable: false,
  };
}

/**
 * A draft kept on the phone, laid over a fresh form. It may have been saved by an earlier version of the form, with
 * other fields and another kind of line, so every field is checked and anything missing takes the fresh value.
 */
export function restorePoDraft<T extends PoFormValues & { own?: OwnAnswers }>(saved: unknown, fresh: T): T {
  if (!saved || typeof saved !== 'object') return fresh;
  const s = saved as Record<string, unknown>;
  const supplier = s.supplier && typeof s.supplier === 'object' ? (s.supplier as { id?: unknown; supplierName?: unknown }) : null;
  const oneTime = s.oneTime && typeof s.oneTime === 'object' ? (s.oneTime as Record<string, unknown>) : {};
  const poType: PoType = s.poType === 'ONE_TIME' ? 'ONE_TIME' : 'DIRECT';
  return {
    ...fresh,
    shopId: text(s.shopId, fresh.shopId),
    poDate: text(s.poDate, fresh.poDate),
    poType,
    supplier: supplier && typeof supplier.id === 'string' && typeof supplier.supplierName === 'string' ? { id: supplier.id, supplierName: supplier.supplierName } : null,
    oneTime: { name: text(oneTime.name), phone: text(oneTime.phone), email: text(oneTime.email) },
    deliveryAddress: text(s.deliveryAddress, fresh.deliveryAddress),
    paymentTerms: text(s.paymentTerms, fresh.paymentTerms),
    requisitioner: text(s.requisitioner, fresh.requisitioner),
    department: text(s.department),
    shipVia: text(s.shipVia),
    fob: text(s.fob),
    shippingTerms: text(s.shippingTerms),
    useManualPoNumber: Boolean(s.useManualPoNumber),
    poNumber: text(s.poNumber),
    remarks: text(s.remarks),
    lines: Array.isArray(s.lines) ? s.lines.map(restoreLine).filter((l): l is PoLineDraft => l !== null) : [],
    ...(s.own && typeof s.own === 'object' && !Array.isArray(s.own) ? { own: s.own as OwnAnswers } : {}),
  };
}

// ---------------------------------------------------------------- receiving goods against an order

/**
 * The rate to receive a line at. With MRP pricing a purchase order's rate includes GST, which is input tax and not part of what
 * the stock costs, so the receipt takes the rate without it (the web's receive-against-an-order form does the same). A rate on an
 * order priced without GST, or a line with no GST, is used as it is. `decimals`: the server keeps four, and the price of a gram needs them.
 */
export function receiptRate(remarks: string | null | undefined, productId: string, rate: number, decimals: 2 | 4 = 2): number {
  const { document } = parsePoRemarks(remarks);
  if (!document.pricesIncludeTax) return rate;
  const taxPercent = Number(document.lineItemTaxes?.find((t) => t.productId === productId)?.taxPercent ?? 0);
  const parts = 10 ** decimals;
  return taxPercent > 0 ? Math.round((rate / (1 + taxPercent / 100)) * parts) / parts : rate;
}

/** Whether the order's rates include GST (MRP pricing), so the receipt shows them without it. */
export function orderPricesIncludeTax(remarks: string | null | undefined): boolean {
  return parsePoRemarks(remarks).document.pricesIncludeTax === true;
}
