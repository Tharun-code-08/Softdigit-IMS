/**
 * The goods issue form, as on the web (apps/web/src/pages/GoodsIssueCreatePage.tsx): the same issue types, the sales
 * order link that fills the lines, the date, storage location, batch and stock checks, and the same remarks.
 * Pure, tested in goods-issue-form.test.ts.
 */
import { parseQuantity } from '@/lib/quantity';

export const ISSUE_TYPES = ['Sales Order', 'Production', 'Maintenance', 'Transfer', 'Damage', 'Others'] as const;
export type IssueType = (typeof ISSUE_TYPES)[number];

export type GiLineDraft = {
  productId: string;
  /** Code and name. */
  label: string;
  /** What the sales order asked for (0 for a line added by hand). */
  soQty: number;
  batch: string;
  issueQty: string;
  uom: string;
  serialised?: boolean;
  serials?: string[];
};

export type GiFormValues = {
  issueType: IssueType;
  otherReason: string;
  salesOrder: { id: string; soNumber: string } | null;
  shopId: string;
  storageLocation: { id: string; name: string } | null;
  giDate: string;
  notes: string;
  lines: GiLineDraft[];
};

/** "Reference: SO-12" then the notes, one per line (the web's remarks). */
export function buildGiRemarks(reference: string | undefined, notes: string): string {
  const parts: string[] = [];
  if (reference?.trim()) parts.push(`Reference: ${reference.trim()}`);
  if (notes.trim()) parts.push(notes.trim());
  return parts.join('\n');
}

/** Batch numbers typed on the lines, as one remarks line ("Batch: SKU-1 B-17; SKU-2 B-9"): a goods issue line has no batch field. */
export function buildBatchRemark(lines: Array<Pick<GiLineDraft, 'productId' | 'label' | 'batch'>>): string {
  const entries = lines
    .filter((line) => line.productId && line.batch.trim())
    .map((line) => `${line.label.split(' — ')[0]?.trim() || line.productId} ${line.batch.trim()}`);
  return entries.length ? `Batch: ${entries.join('; ')}` : '';
}

type SalesOrderLike = { items?: Array<{ productId: string; quantity: number; shippedQty?: number; uom?: string; product?: { productCode?: string; description?: string; isSerialised?: boolean } }> };

/** A sales order's lines as issue lines: only what is still unshipped (a fully shipped line starts at 0). */
export function linesFromSalesOrder(order: SalesOrderLike, serialsOn: boolean): GiLineDraft[] {
  return (order.items ?? []).map((item) => {
    const qty = Number(item.quantity) || 0;
    const remaining = Math.max(0, qty - (Number(item.shippedQty ?? 0) || 0));
    const code = item.product?.productCode ?? '';
    const desc = item.product?.description ?? '';
    return {
      productId: item.productId,
      label: code ? `${code} — ${desc}` : desc || item.productId,
      soQty: qty,
      batch: '',
      issueQty: String(remaining),
      uom: item.uom || 'pcs',
      serialised: serialsOn && Boolean(item.product?.isSerialised),
      serials: [],
    };
  });
}

/** A line added by hand, as on the web: quantity 1. */
export function manualLine(product: { id: string; productCode: string; description: string; uom: string; isSerialised?: boolean }, serialsOn: boolean): GiLineDraft {
  return { productId: product.id, label: `${product.productCode} — ${product.description}`, soQty: 0, batch: '', issueQty: '1', uom: product.uom, serialised: serialsOn && Boolean(product.isSerialised), serials: [] };
}

/** The lines that will be issued: a product with a quantity above 0 (the web drops the rest). */
export function issuedLines(lines: GiLineDraft[]): GiLineDraft[] {
  return lines.filter((line) => line.productId && parseQuantity(line.issueQty) > 0);
}

/**
 * The first thing to fix before saving, in the web's words; null when it can be saved. `stock` is what the plant
 * holds of each product that is known.
 */
export function goodsIssueProblem(values: GiFormValues, stock: ReadonlyMap<string, number>, today: string): string | null {
  if (!values.shopId) return 'Select a plant before saving';
  if (!values.giDate || values.giDate > today) return 'Issue date cannot be in the future';
  if (values.issueType === 'Others' && !values.otherReason.trim()) return 'Enter the other reason for this issue';
  const lines = issuedLines(values.lines);
  if (lines.length === 0) return 'Add at least one line with an issue quantity greater than zero';
  // A product whose stock is not known here is left to the server, which refuses an issue the plant cannot cover.
  const over = lines.find((line) => {
    const available = stock.get(line.productId);
    return available !== undefined && parseQuantity(line.issueQty) > available;
  });
  if (over) return `Issue quantity cannot exceed available stock at the selected plant (${over.label.split(' — ')[0]}: ${stock.get(over.productId)} available)`;
  return null;
}

export type GoodsIssueBody = {
  giDate: string;
  shopId: string;
  issueType: IssueType;
  otherReason?: string;
  remarks?: string;
  items: Array<{ productId: string; quantity: number; uom: string; serialNumbers?: string[] }>;
};

/** The body for `POST /goods-issues`: the same the web sends. */
export function goodsIssueBody(values: GiFormValues): GoodsIssueBody {
  const lines = issuedLines(values.lines);
  const reference = values.issueType === 'Sales Order' ? values.salesOrder?.soNumber : undefined;
  const remarks = [buildGiRemarks(reference, values.notes), values.storageLocation ? `Storage: ${values.storageLocation.name}` : '', buildBatchRemark(lines)]
    .filter(Boolean)
    .join('\n');
  return {
    giDate: values.giDate,
    shopId: values.shopId,
    issueType: values.issueType,
    ...(values.issueType === 'Others' ? { otherReason: values.otherReason.trim() } : {}),
    ...(remarks ? { remarks } : {}),
    items: lines.map((line) => ({ productId: line.productId, quantity: parseQuantity(line.issueQty), uom: line.uom, ...(line.serialised ? { serialNumbers: line.serials ?? [] } : {}) })),
  };
}
