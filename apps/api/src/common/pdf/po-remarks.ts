export type PoLineTax = { productId?: string; lineDescription?: string; lineIndex?: number; taxPercent: number };

/**
 * Tax % for one PO line, as the web works it out: the entry at the line's position when it is
 * the same line, else the first entry for its product (or, for a service line, its description).
 */
export function taxPercentForPoLine(
  lineItemTaxes: PoLineTax[] | undefined,
  line: { productId?: string | null; lineDescription?: string | null },
  lineIndex: number,
): number {
  if (!lineItemTaxes?.length) return 0;
  const same = (entry: PoLineTax) =>
    entry.productId
      ? entry.productId === line.productId
      : Boolean(entry.lineDescription) && entry.lineDescription === (line.lineDescription ?? '').trim();
  const row = lineItemTaxes.find((t) => t.lineIndex === lineIndex && same(t)) ?? lineItemTaxes.find(same);
  const pct = Number(row?.taxPercent ?? 0);
  return Number.isFinite(pct) && pct > 0 ? pct : 0;
}

/** Mirrors web `po-document` marker parsing for server-side PDF generation. */
export type PoDocumentMeta = {
  buyerCompanyName?: string;
  buyerAddress?: string;
  buyerPhone?: string;
  vendorCompanyName?: string;
  vendorContact?: string;
  vendorAddress?: string;
  vendorCityStateZip?: string;
  vendorPhone?: string;
  shipToCompany?: string;
  shipToAddress?: string;
  shipToCityStateZip?: string;
  shipToPhone?: string;
  shipToName?: string;
  requisitioner?: string;
  department?: string;
  paymentTerms?: string;
  shipVia?: string;
  fob?: string;
  shippingTerms?: string;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
  shippingAmount?: number;
  taxAmount?: number;
  /** One entry per line: matched by position, then by product (or a service line's description). */
  lineItemTaxes?: PoLineTax[];
  /** MRP pricing: the line rates include GST. */
  pricesIncludeTax?: boolean;
};

const MARKER = '<!--PO_DOCUMENT:';
const MARKER_END = '-->';

export function parsePoRemarks(remarks?: string | null): {
  humanRemarks: string;
  document: PoDocumentMeta;
} {
  if (!remarks?.trim()) {
    return { humanRemarks: '', document: {} };
  }
  const idx = remarks.indexOf(MARKER);
  if (idx === -1) {
    return { humanRemarks: remarks.trim(), document: {} };
  }
  const humanRemarks = remarks.slice(0, idx).trim();
  const jsonPart = remarks.slice(idx + MARKER.length);
  const end = jsonPart.lastIndexOf(MARKER_END);
  const raw = end >= 0 ? jsonPart.slice(0, end) : jsonPart;
  try {
    return { humanRemarks, document: JSON.parse(raw) as PoDocumentMeta };
  } catch {
    return { humanRemarks: remarks.trim(), document: {} };
  }
}

/**
 * The remarks to store for an order: the person's own text, then the document fields as the web writes them, so an
 * order made from any channel (web, phone, WhatsApp) reads the same everywhere. Same format as the web's
 * `encodePoRemarks`; nothing is added when there are no document fields.
 */
export function encodePoRemarks(humanRemarks: string, document: PoDocumentMeta): string {
  const trimmed = humanRemarks.trim();
  const hasDoc = Object.entries(document).some(([key, v]) => {
    if (key === 'lineItemTaxes') return Array.isArray(v) && v.length > 0;
    return v !== undefined && v !== null && String(v).trim() !== '';
  });
  if (!hasDoc) return trimmed;
  const payload = `${MARKER}${JSON.stringify(document)}${MARKER_END}`;
  return trimmed ? `${trimmed}\n${payload}` : payload;
}
