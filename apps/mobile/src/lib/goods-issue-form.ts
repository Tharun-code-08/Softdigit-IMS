/**
 * The goods issue form, as on the web (apps/web/src/pages/GoodsIssueCreatePage.tsx): the same issue types, the sales
 * order link that fills the lines, the date, storage location, batch and serial fields, and the same remarks.
 * Pure, tested in goods-issue-form.test.ts.
 */
import type { FieldErrors } from '@/lib/errors';
import { parseQuantity } from '@/lib/quantity';

export const ISSUE_TYPES = ['Usage', 'Sales Order', 'Production', 'Maintenance', 'Transfer', 'Damage', 'Others'] as const;
export type IssueType = (typeof ISSUE_TYPES)[number];

/** Types that carry a written reason. */
export const needsReason = (type: IssueType): boolean => type === 'Others' || type === 'Usage';

/** The reason the website fills in for Usage: what was issued, and when it was entered. */
export function buildUsageReason(at: Date = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const hour = at.getHours() % 12 || 12;
  return `Usage of the stock on ${two(at.getDate())}/${two(at.getMonth() + 1)}/${at.getFullYear()} and ${two(hour)}:${two(at.getMinutes())} ${at.getHours() < 12 ? 'AM' : 'PM'}`;
}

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

/** The first thing to fix before saving, in the web's words; null when it can be saved. */
export function goodsIssueProblem(values: GiFormValues, today: string): string | null {
  if (!values.shopId) return 'Select a plant before saving';
  if (!values.giDate || values.giDate > today) return 'Issue date cannot be in the future';
  if (needsReason(values.issueType) && !values.otherReason.trim()) {
    return values.issueType === 'Usage' ? 'Enter the usage reason for this issue' : 'Enter the other reason for this issue';
  }
  if (issuedLines(values.lines).length === 0) return 'Add at least one line with an issue quantity greater than zero';
  return null;
}

/**
 * A warning, not a refusal: the phone's stock figure may be old, so the server decides. `stock` is what the plant
 * holds of each product that is known here.
 */
export function stockWarning(values: GiFormValues, stock: ReadonlyMap<string, number>): string | null {
  const over = issuedLines(values.lines).filter((line) => {
    const available = stock.get(line.productId);
    return available !== undefined && parseQuantity(line.issueQty) > available;
  });
  if (!over.length) return null;
  const first = over[0]!;
  const more = over.length > 1 ? ` and ${over.length - 1} more` : '';
  return `This phone shows ${stock.get(first.productId)} of ${first.label.split(' — ')[0]} here${more}: less than you are issuing.`;
}

/** The server's "items.0.quantity" as the fields of this form's lines (only lines with a quantity are sent). */
export function issueLineErrors(fields: FieldErrors, lines: GiLineDraft[]): Record<string, Record<string, string>> {
  const sent = issuedLines(lines);
  const out: Record<string, Record<string, string>> = {};
  for (const [path, message] of Object.entries(fields)) {
    const match = /^items\.(\d+)\.(.+)$/.exec(path);
    const line = match ? sent[Number(match[1])] : undefined;
    if (line && match) (out[line.productId] ??= {})[match[2]!] = message;
  }
  return out;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '');

/** A queued document without its form (kept by an earlier build): the form filled from what was to be sent. */
export function giFormFromPayload(payload: Record<string, unknown>): GiFormValues {
  const type = text(payload.issueType ?? payload.issueReason) as IssueType;
  const items = Array.isArray(payload.items) ? (payload.items as Record<string, unknown>[]) : [];
  return {
    issueType: (ISSUE_TYPES as readonly string[]).includes(type) ? type : 'Sales Order',
    otherReason: text(payload.otherReason),
    salesOrder: null,
    shopId: text(payload.shopId),
    storageLocation: null,
    giDate: text(payload.giDate),
    notes: text(payload.remarks),
    lines: items.map((item) => ({
      productId: text(item.productId),
      label: 'Product',
      soQty: 0,
      batch: '',
      issueQty: text(item.quantity),
      uom: text(item.uom),
      serialised: Array.isArray(item.serialNumbers),
      serials: Array.isArray(item.serialNumbers) ? (item.serialNumbers as string[]) : [],
    })),
  };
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
    ...(needsReason(values.issueType) ? { otherReason: values.otherReason.trim() } : {}),
    ...(remarks ? { remarks } : {}),
    items: lines.map((line) => ({ productId: line.productId, quantity: parseQuantity(line.issueQty), uom: line.uom, ...(line.serialised ? { serialNumbers: line.serials ?? [] } : {}) })),
  };
}
