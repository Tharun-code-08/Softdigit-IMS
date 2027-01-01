/**
 * The purchase order form, as on the web (apps/web/src/pages/PurchaseOrdersPage.tsx): the same fields, line columns,
 * GST rules and totals. The phone works the amounts out itself, as the web does, so what a person sees before saving is
 * what the web would show. Pure, tested in po-form.test.ts.
 */
import { encodePoRemarks, parsePoRemarks, type PoDocumentMeta } from '@/lib/po-document';

export const PAYMENT_TERMS = ['Immediate', 'Net 15', 'Net 30', 'Net 45', 'Net 60'] as const;
export const DEFAULT_PAYMENT_TERMS = 'Net 30';

export const DEPARTMENT_OPTIONS = ['Procurement', 'IT', 'Operations', 'Warehouse', 'Sales', 'Finance'] as const;

/** Values are what is stored (and printed on the order); labels are what the web's pickers show. */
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
  { value: 'FOB Origin — Buyer owns from seller dock', label: 'FOB Origin' },
  { value: 'FOB Destination — Seller risk until delivery', label: 'FOB Destination' },
  { value: 'FOB Origin, Freight Prepaid', label: 'FOB Origin, Freight Prepaid' },
  { value: 'FOB Origin, Freight Collect', label: 'FOB Origin, Freight Collect' },
  { value: 'FOB Destination, Freight Prepaid', label: 'FOB Destination, Freight Prepaid' },
  { value: 'FOB Destination, Freight Collect', label: 'FOB Destination, Freight Collect' },
] as const;

export const SHIPPING_TERMS_OPTIONS = [
  { value: 'Prepaid — Seller pays freight', label: 'Prepaid' },
  { value: 'Collect — Buyer pays on delivery', label: 'Collect' },
  { value: 'Prepaid & Add — Seller pays, invoices buyer', label: 'Prepaid & Add' },
  { value: 'Third Party — Billed to third party', label: 'Third Party' },
  { value: 'No Charge — Free shipping', label: 'No Charge' },
  { value: 'CIF — Cost, Insurance & Freight', label: 'CIF' },
  { value: 'EXW — Ex Works', label: 'EXW (Ex Works)' },
  { value: 'DAP — Delivered at Place', label: 'DAP' },
] as const;

export const PO_TYPES = [
  { value: 'DIRECT', label: 'Direct PO' },
  { value: 'ONE_TIME', label: 'One Time Supplier' },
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
  /** What shows as the line's title: the product's code and name, or "Service line". */
  label: string;
  /** Shown as "Description" and sent with the line. */
  lineDescription: string;
  lineCategory: string;
  /** What the delivery plant holds now, and its minimum (read only). */
  currentStock: number;
  minStock: number;
  orderQty: string;
  uom: string;
  rate: string;
  /** Empty is "not set" (0). */
  taxPercent: string;
  /** A non-taxable product's GST is fixed at 0. */
  nonTaxable: boolean;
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

/** A line for a service (no product): a description, a quantity, a rate and a GST %. */
export function serviceLine(key: string): PoLineDraft {
  return { key, label: 'Service line', lineDescription: '', lineCategory: 'Service', currentStock: 0, minStock: 0, orderQty: '1', uom: '', rate: '', taxPercent: '', nonTaxable: false };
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

/** "Subtotal (Excl. GST)", "GST / Tax" and "Gross Amount" of the whole order. */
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
  if (!date.trim()) return 'Date is required';
  if (date > today) return 'PO date cannot be in the future';
  return null;
}

const MOBILE = /^\+?[0-9(][0-9\s\-()]*$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A one-time supplier: name and mobile number required, email optional (the server checks the same). */
export function oneTimeSupplierProblem(details: { name: string; phone: string; email: string }): string | null {
  const name = details.name.trim();
  if (!name) return "Enter the one-time supplier's name";
  if (name.length > 120) return "The one-time supplier's name is too long (at most 120 characters)";
  const phone = details.phone.trim();
  if (!phone) return "Enter the one-time supplier's mobile number";
  if (!MOBILE.test(phone)) return "The one-time supplier's mobile number can only have digits, spaces, dashes and a leading +";
  const digits = phone.replace(/[^0-9]/g, '');
  if (digits.length < 7 || digits.length > 15) return "The one-time supplier's mobile number must have 7 to 15 digits";
  const email = details.email.trim();
  if (email && (email.length > 254 || !EMAIL.test(email))) return "The one-time supplier's email is not a valid email address";
  return null;
}

/** The first thing to fix on the lines, in plain words naming the line; null when they can be saved. */
export function lineProblem(lines: PoLineDraft[]): string | null {
  if (lines.length === 0) return 'Add at least one item.';
  for (const [index, line] of lines.entries()) {
    const at = `Line ${index + 1}`;
    if (!line.productId && !line.lineDescription.trim()) return `${at}: select a product or enter a description.`;
    if (!(num(line.orderQty) > 0)) return `${at}: order quantity must be more than 0.`;
    if (Math.round(num(line.orderQty) * 1000) !== num(line.orderQty) * 1000) return `${at}: use at most 3 decimals in the quantity.`;
    if (!(num(line.rate) > 0)) return `${at}: rate must be more than 0.`;
    const tax = line.taxPercent.trim();
    if (tax && !(num(tax) >= 0 && num(tax) <= 100)) return `${at}: GST % must be between 0 and 100.`;
  }
  return null;
}

export type PoFormValues = {
  shopId: string;
  poDate: string;
  poType: PoType;
  supplier: { id: string; supplierName: string } | null;
  oneTime: { name: string; phone: string; email: string };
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
};

/** What the delivery plant gives the printed order (the web's "ship to"): its name, address and contact. */
export type PoPlant = { shopName: string; address?: string | null; contactPerson?: string | null; mobile?: string | null; email?: string | null };

/** The order's document fields, as the web writes them into `remarks`. */
export function documentFromForm(values: PoFormValues, plant?: PoPlant | null): PoDocumentMeta {
  const lineItemTaxes = values.lines
    .map((line, lineIndex) => ({
      lineIndex,
      ...(line.productId ? { productId: line.productId } : {}),
      ...(!line.productId && line.lineDescription.trim() ? { lineDescription: line.lineDescription.trim() } : {}),
      taxPercent: effectiveTaxPercent(line),
    }))
    .filter((entry) => entry.productId || entry.lineDescription);
  const shipToAddress = values.deliveryAddress.trim() || plant?.address?.trim() || '';
  return {
    requisitioner: values.requisitioner.trim() || undefined,
    department: values.department.trim() || undefined,
    paymentTerms: values.paymentTerms.trim() || undefined,
    shipVia: values.shipVia || undefined,
    fob: values.fob || undefined,
    shippingTerms: values.shippingTerms || undefined,
    lineItemTaxes: lineItemTaxes.length ? lineItemTaxes : undefined,
    ...(values.pricesIncludeTax ? { pricesIncludeTax: true } : {}),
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
export const PO_LINE_MARKS = ['productId', 'lineDescription', 'orderQty', 'uom', 'rate'] as const;

export type PurchaseOrderCreateBody = {
  shopId: string;
  poDate: string;
  poNumber?: string;
  supplier: string;
  supplierId?: string;
  oneTimeSupplierName?: string;
  oneTimeSupplierPhone?: string;
  oneTimeSupplierEmail?: string;
  remarks: string;
  items: { productId?: string; lineDescription?: string; lineCategory?: string; orderQty: number; rate: number; uom?: string }[];
};

/** The body for `POST /purchase-orders`: the same the web sends. */
export function purchaseOrderBody(values: PoFormValues, plant?: PoPlant | null): PurchaseOrderCreateBody {
  const oneTime = values.poType === 'ONE_TIME';
  return {
    shopId: values.shopId,
    poDate: values.poDate,
    ...(values.useManualPoNumber && values.poNumber.trim() ? { poNumber: values.poNumber.trim() } : {}),
    supplier: oneTime ? ONE_TIME_SUPPLIER_NAME : (values.supplier?.supplierName ?? ''),
    ...(!oneTime && values.supplier ? { supplierId: values.supplier.id } : {}),
    ...(oneTime
      ? {
          oneTimeSupplierName: values.oneTime.name.trim(),
          oneTimeSupplierPhone: values.oneTime.phone.trim(),
          ...(values.oneTime.email.trim() ? { oneTimeSupplierEmail: values.oneTime.email.trim() } : {}),
        }
      : {}),
    remarks: encodePoRemarks(values.remarks, documentFromForm(values, plant)),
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
      };
    }),
  };
}

/** The first thing to fix before the order can be saved, in plain words; null when it can be saved. */
export function purchaseOrderProblem(values: PoFormValues, today: string): string | null {
  if (!values.shopId) return 'Delivery plant is required';
  if (values.poType === 'ONE_TIME') {
    const problem = oneTimeSupplierProblem(values.oneTime);
    if (problem) return problem;
  } else if (!values.supplier) {
    return 'Supplier is required';
  }
  const date = poDateProblem(values.poDate, today);
  if (date) return date;
  if (values.useManualPoNumber && !values.poNumber.trim()) return 'Enter the PO number, or switch to an automatic number.';
  return lineProblem(values.lines);
}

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
 * A saved order's Subtotal (Excl. GST), GST / Tax, shipping and Gross Amount, worked out as the web does from the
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
      rate: text(l.rate),
      taxPercent: text(l.taxPercent),
      nonTaxable: Boolean(l.nonTaxable),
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
export function restorePoDraft<T extends PoFormValues>(saved: unknown, fresh: T): T {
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
  };
}

// ---------------------------------------------------------------- receiving goods against an order

/**
 * The rate to receive a line at. With MRP pricing a purchase order's rate includes GST, which is input tax and not part of what
 * the stock costs, so the receipt takes the rate without it (the web's receive-against-an-order form does the same). A rate on an
 * order priced without GST, or a line with no GST, is used as it is.
 */
export function receiptRate(remarks: string | null | undefined, productId: string, rate: number): number {
  const { document } = parsePoRemarks(remarks);
  if (!document.pricesIncludeTax) return rate;
  const taxPercent = Number(document.lineItemTaxes?.find((t) => t.productId === productId)?.taxPercent ?? 0);
  return taxPercent > 0 ? Math.round((rate / (1 + taxPercent / 100)) * 100) / 100 : rate;
}

/** Whether the order's rates include GST (MRP pricing), so the receipt shows them without it. */
export function orderPricesIncludeTax(remarks: string | null | undefined): boolean {
  return parsePoRemarks(remarks).document.pricesIncludeTax === true;
}
