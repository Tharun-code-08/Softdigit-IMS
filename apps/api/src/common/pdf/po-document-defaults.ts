import { encodePoRemarks, type PoDocumentMeta } from './po-remarks';

/**
 * What an order made without the web form (a WhatsApp order, for one) is given, so it carries the same payment terms,
 * ship-to and per-line GST as one made on the web (apps/web/src/lib/po-form-document.ts). Pure, tested in
 * po-document-defaults.spec.ts.
 */
export const PO_PAYMENT_TERMS = ['Immediate', 'Net 15', 'Net 30', 'Net 45', 'Net 60'] as const;
export const DEFAULT_PO_PAYMENT_TERMS = 'Net 30';

/** The supplier's own terms when they are one the order form offers, else Net 30 (as the web form starts). */
export function poPaymentTerms(supplierTerms?: string | null): string {
  const terms = supplierTerms?.trim();
  return terms && (PO_PAYMENT_TERMS as readonly string[]).includes(terms) ? terms : DEFAULT_PO_PAYMENT_TERMS;
}

/** A non-taxable product charges no GST, whatever rate it carries; else the product's effective rate (never negative). */
export function poLineTaxPercent(product: { taxPreference?: string | null }, effectiveGstRate: number): number {
  if (product.taxPreference === 'NON_TAXABLE') return 0;
  return Number.isFinite(effectiveGstRate) && effectiveGstRate > 0 ? effectiveGstRate : 0;
}

/** The delivery plant: its name, address and contact are the order's ship-to. */
export type PoPlant = { shopName: string; address?: string | null; contactPerson?: string | null; mobile?: string | null; email?: string | null };

/**
 * The document fields of an order, in the order the web writes them: who asked, payment terms, the GST of each line
 * (keyed by its position and product), MRP pricing, and the plant as ship-to.
 */
export function purchaseOrderDocument(args: {
  lines: Array<{ productId: string; taxPercent: number }>;
  paymentTerms: string;
  requisitioner?: string | null;
  plant?: PoPlant | null;
  pricesIncludeTax: boolean;
}): PoDocumentMeta {
  const { plant } = args;
  const shipToAddress = plant?.address?.trim() || undefined;
  return {
    requisitioner: args.requisitioner?.trim() || undefined,
    paymentTerms: args.paymentTerms.trim() || undefined,
    lineItemTaxes: args.lines.length ? args.lines.map((line, lineIndex) => ({ lineIndex, productId: line.productId, taxPercent: Math.max(0, line.taxPercent) })) : undefined,
    ...(args.pricesIncludeTax ? { pricesIncludeTax: true } : {}),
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
      : {}),
  };
}

/** The remarks to store: the person's text (if any) and the document. */
export function purchaseOrderRemarks(humanRemarks: string | null | undefined, document: PoDocumentMeta): string {
  return encodePoRemarks(humanRemarks ?? '', document);
}

/**
 * One line's amounts, as the web and phone work them: GST added on top of quantity × rate, or, with MRP pricing (the rate
 * includes GST), the line total is quantity × rate and the net and GST are worked back out of it.
 */
export function poLineAmounts(line: { quantity: number; rate: number; taxPercent: number }, pricesIncludeTax: boolean) {
  const amount = (Number.isFinite(line.quantity) ? line.quantity : 0) * (Number.isFinite(line.rate) ? line.rate : 0);
  const taxPercent = Math.max(0, Number.isFinite(line.taxPercent) ? line.taxPercent : 0);
  if (pricesIncludeTax) {
    const subtotal = Math.round((amount / (1 + taxPercent / 100)) * 100) / 100;
    return { subtotal, taxAmount: Math.round((amount - subtotal) * 100) / 100, lineTotal: amount };
  }
  const taxAmount = amount * (taxPercent / 100);
  return { subtotal: amount, taxAmount, lineTotal: amount + taxAmount };
}

/** An order's Subtotal (Excl. GST), GST / Tax and Gross Amount. */
export function poOrderTotals(lines: Array<{ quantity: number; rate: number; taxPercent: number }>, pricesIncludeTax: boolean) {
  const sum = lines.reduce(
    (acc, line) => {
      const row = poLineAmounts(line, pricesIncludeTax);
      return { subtotal: acc.subtotal + row.subtotal, taxTotal: acc.taxTotal + row.taxAmount, grandTotal: acc.grandTotal + row.lineTotal };
    },
    { subtotal: 0, taxTotal: 0, grandTotal: 0 },
  );
  const round = (n: number) => Math.round(n * 100) / 100;
  return { subtotal: round(sum.subtotal), taxTotal: round(sum.taxTotal), grandTotal: round(sum.grandTotal) };
}
