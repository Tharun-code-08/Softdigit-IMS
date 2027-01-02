/**
 * The goods issue form, as on the web (apps/web/src/pages/GoodsIssueCreatePage.tsx): the same issue types, the sales
 * order link that fills the lines, the date, storage location, batch and serial fields, and the same remarks.
 * Pure, tested in goods-issue-form.test.ts.
 */
import { ownBody, type CompanyField, type OwnAnswers } from '@/lib/company-fields';
import type { FieldErrors } from '@/lib/errors';
import { clockOf } from '@/lib/kit/clock';
import { inStockUnit, inTypedUnit } from '@/lib/line-units';
import { parseQuantity } from '@/lib/quantity';
import { answersSent, keptAnswers, lineName, UNNAMED, type Facts } from '@/lib/queued-form';
import { addQuantity } from '@/lib/scan-add';
import { serialProblem } from '@/lib/serials';

export const ISSUE_TYPES = ['Usage', 'Sales Order', 'Production', 'Maintenance', 'Transfer', 'Damage', 'Others'] as const;
export type IssueType = (typeof ISSUE_TYPES)[number];
/** How a type is shown. The value itself is sent, and drafts hold it. */
export const issueTypeText = (type: string): string => (type === 'Sales Order' ? 'Sales order' : type);

/** Types that carry a written reason. */
export const needsReason = (type: string): boolean => type === 'Others' || type === 'Usage';

/** The reason the website fills in for Usage: what was issued, and when it was entered, by the clocks of the company. */
export function buildUsageReason(at: Date = new Date()): string {
  const { date, time } = clockOf(at);
  const [year, month, day] = date.split('-');
  const [hour, minute] = time.split(':');
  return `Usage of the stock on ${day}/${month}/${year} and ${String(Number(hour) % 12 || 12).padStart(2, '0')}:${minute} ${Number(hour) < 12 ? 'AM' : 'PM'}`;
}

export type GiLineDraft = {
  productId: string;
  /** Code and name. */
  label: string;
  /** What the sales order asked for (0 for a line added by hand). */
  soQty: number;
  batch: string;
  issueQty: string;
  /** What the product is kept in, and what is sent. */
  uom: string;
  /** What the quantity is typed in, where that is another one: grams of what is kept in kilograms (lib/line-units). Left out by earlier builds. */
  unit?: string;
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
  /** The answers to the company's own fields. */
  own: OwnAnswers;
};

/** What can be marked in a line, in the server's words (`lines` of the form). */
export const ISSUE_LINE_MARKS = ['quantity', 'serialNumbers'] as const;

/** `type`: what most issues of this company are for. Usage comes with its reason filled in. */
export const emptyIssue = (shopId: string, today: string, type: IssueType): GiFormValues => ({
  issueType: type, otherReason: type === 'Usage' ? buildUsageReason() : '', salesOrder: null, shopId, storageLocation: null, giDate: today, notes: '', lines: [], own: {},
});

/** What a kept or queued entry holds, made whole: earlier builds used other names and left some of it out. */
export function restoredIssue(kept: unknown, start: GiFormValues): GiFormValues {
  const was = (typeof kept === 'object' && kept !== null ? kept : {}) as Partial<GiFormValues> & { issueReason?: string; remarks?: string };
  const type = (was.issueType ?? was.issueReason) as IssueType | undefined;
  return {
    issueType: type && ISSUE_TYPES.includes(type) ? type : 'Sales Order',
    otherReason: was.otherReason ?? '',
    salesOrder: was.salesOrder ?? null,
    shopId: was.shopId || start.shopId,
    storageLocation: was.storageLocation ?? null,
    giDate: was.giDate || start.giDate,
    notes: was.notes ?? was.remarks ?? '',
    lines: Array.isArray(was.lines)
      ? was.lines.map((line) => ({ ...line, soQty: line.soQty ?? 0, batch: line.batch ?? '', issueQty: line.issueQty ?? (line as unknown as { quantity?: string }).quantity ?? '1', serials: line.serials ?? [] }))
      : [],
    own: keptAnswers(was.own),
  };
}

/** Nothing is worth keeping yet. The reason for Usage is filled in by itself, so it alone is not something typed. */
export const isEmptyIssue = ({ lines, notes, issueType, otherReason, own }: GiFormValues, { isCorrection = false } = {}): boolean =>
  lines.length === 0 && (isCorrection || (!notes.trim() && (issueType === 'Usage' || !otherReason.trim()) && Object.keys(own).length === 0));

const typedIn = ({ productId, issueQty, unit, batch, serials = [] }: GiLineDraft) => [productId, issueQty, unit, batch, serials];
/** Whether two lists of lines say the same of what a person types. What is read about a product is none of that. */
export const sameIssueLines = (one: readonly GiLineDraft[], other: readonly GiLineDraft[]): boolean => JSON.stringify(one.map(typedIn)) === JSON.stringify(other.map(typedIn));

/** The reason that goes along with another kind of issue: Usage comes with its own, and some have none. */
export const reasonFor = (issueType: string, otherReason: string): string => (!needsReason(issueType) ? '' : issueType === 'Usage' && !otherReason.trim() ? buildUsageReason() : otherReason);
/** Only an issue for a sales order names one. */
export const withIssueType = ({ salesOrder, otherReason }: GiFormValues, issueType: IssueType): Partial<GiFormValues> => ({
  issueType,
  salesOrder: issueType === 'Sales Order' ? salesOrder : null,
  otherReason: reasonFor(issueType, otherReason),
});
/** Filled in by a sales order, and not added by hand. */
const isOfOrder = ({ soQty }: GiLineDraft): boolean => soQty > 0;
export const hasOrderLines = (lines: readonly GiLineDraft[]): boolean => lines.some(isOfOrder);
/** Another sales order: the lines of the one before go at once, or they would be issued for this one while its own are on their way. */
export const withSalesOrder = ({ lines }: GiFormValues, salesOrder: { id: string; soNumber: string }): Partial<GiFormValues> => ({ salesOrder, lines: lines.filter((line) => !isOfOrder(line)) });
/** Another shop has storage places, orders and serial numbers of its own. The lines that an order has filled in go with it. */
export const withIssuingShop = ({ salesOrder, lines }: GiFormValues, shopId: string): Partial<GiFormValues> => ({
  shopId, storageLocation: null, salesOrder: null, lines: lines.filter((line) => salesOrder === null || !isOfOrder(line)).map((line) => ({ ...line, serials: [] })),
});

/** The lines with the name, the unit and the rule for serial numbers of products that a document of an earlier build only numbers. */
export function issueLinesAsKnown(lines: readonly GiLineDraft[], facts: Facts, hasSerials: boolean): GiLineDraft[] {
  return lines.map((line) => {
    const product = line.label === UNNAMED ? facts.get(line.productId) : undefined;
    return product ? { ...line, label: lineName(product), uom: line.uom || product.uom, serialised: hasSerials && Boolean(product.isSerialised) } : line;
  });
}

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

type SalesOrderLike = { shopId?: string; items?: Array<{ productId: string; quantity: number; shippedQty?: number; uom?: string; product?: { productCode?: string; description?: string; isSerialised?: boolean } }> };

/**
 * A sales order's lines as issue lines: only what is still unshipped (a fully shipped line starts at 0). A product that the order has
 * twice, such as at two prices, is one line here, as the form knows a line by its product.
 */
export function linesFromSalesOrder(order: SalesOrderLike, serialsOn: boolean): GiLineDraft[] {
  const lines = new Map<string, GiLineDraft>();
  for (const item of order.items ?? []) {
    const qty = Number(item.quantity) || 0;
    const remaining = Math.max(0, qty - (Number(item.shippedQty ?? 0) || 0));
    const before = lines.get(item.productId);
    const code = item.product?.productCode ?? '';
    const desc = item.product?.description ?? '';
    lines.set(item.productId, before ? { ...before, soQty: addQuantity(before.soQty, qty), issueQty: String(addQuantity(before.issueQty, remaining)) } : {
      productId: item.productId,
      label: code ? lineName({ productCode: code, description: desc }) : desc || item.productId,
      soQty: qty,
      batch: '',
      issueQty: String(remaining),
      uom: item.uom || 'pcs',
      serialised: serialsOn && Boolean(item.product?.isSerialised),
      serials: [],
    });
  }
  return [...lines.values()];
}

/** The lines of the chosen order, once they have been read. What was added by hand meanwhile stays, but for a product that the order has too. */
export function withOrderLines({ shopId, lines }: GiFormValues, order: SalesOrderLike, serialsOn: boolean): Partial<GiFormValues> {
  const filled = linesFromSalesOrder(order, serialsOn);
  return { shopId: shopId || (order.shopId ?? ''), lines: [...filled, ...lines.filter((line) => !isOfOrder(line) && !filled.some(({ productId }) => productId === line.productId))] };
}

/** A line added by hand, as on the web: quantity 1. */
export function manualLine(product: { id: string; productCode: string; description: string; uom: string; isSerialised?: boolean }, serialsOn: boolean): GiLineDraft {
  return { productId: product.id, label: lineName(product), soQty: 0, batch: '', issueQty: '1', uom: product.uom, serialised: serialsOn && Boolean(product.isSerialised), serials: [] };
}

/** How much leaves the stock, in the unit of the product: a line in grams of what is kept in kilograms is worked out. NaN while there is no number. */
export const issuedQuantity = ({ issueQty, unit, uom }: Pick<GiLineDraft, 'issueQty' | 'unit' | 'uom'>): number => inStockUnit(parseQuantity(issueQty), unit, uom);

/**
 * A product that was picked or scanned: a line for it, or more on the one that it has. `quantity` is in the unit of the product, whatever the line is
 * typed in.
 */
export function withIssued(lines: readonly GiLineDraft[], product: Parameters<typeof manualLine>[0], quantity: number, serialsOn: boolean): GiLineDraft[] {
  if (!lines.some(({ productId }) => productId === product.id)) return [...lines, { ...manualLine(product, serialsOn), issueQty: String(quantity) }];
  return lines.map((line) => (line.productId === product.id ? { ...line, issueQty: String(addQuantity(parseQuantity(line.issueQty) || 0, inTypedUnit(quantity, line.unit, line.uom))) } : line));
}

/** The lines that will be issued: a product with a quantity above 0 (the web drops the rest). */
export function issuedLines(lines: GiLineDraft[]): GiLineDraft[] {
  return lines.filter((line) => line.productId && parseQuantity(line.issueQty) > 0);
}

function lineProblems({ issueQty, unit, uom, serialised, label, serials = [] }: GiLineDraft): FieldErrors {
  // Nothing typed, and 0, mean that the line is not issued.
  if (!issueQty.trim()) return {};
  const quantity = parseQuantity(issueQty);
  if (!(quantity >= 0)) return { quantity: 'Enter a quantity, or 0 to leave it out' };
  const leaves = issuedQuantity({ issueQty, unit, uom });
  if (Number.isNaN(leaves)) return { quantity: `Enter the quantity in ${uom}` };
  if (quantity > 0 && leaves === 0) return { quantity: `That is too little: the stock is counted in ${uom}, with four decimals` };
  const serial = serialised && quantity > 0 ? serialProblem(label, leaves, serials) : null;
  return serial ? { serialNumbers: serial } : {};
}

/** What is missing or wrong, by the fields of the form, in the web's words. */
export function goodsIssueProblems({ shopId, giDate, issueType, otherReason, lines }: Pick<GiFormValues, 'shopId' | 'giDate' | 'otherReason' | 'lines'> & { issueType: string }, today: string): FieldErrors {
  const marked = Object.fromEntries(lines.flatMap((line, index) => Object.entries(lineProblems(line)).map(([name, said]) => [`lines.${index}.${name}`, said])));
  return {
    ...(shopId ? {} : { shopId: 'Choose the shop that the goods leave' }),
    ...(giDate && giDate <= today ? {} : { giDate: giDate ? 'Issue date cannot be in the future' : 'Choose a date' }),
    ...(needsReason(issueType) && !otherReason.trim() ? { otherReason: issueType === 'Usage' ? 'Say what the goods are used for' : 'Say what the goods are for' } : {}),
    ...(issuedLines(lines).length > 0 || Object.keys(marked).length > 0 ? {} : { lines: 'Add a product, and enter how many go out' }),
    ...marked,
  };
}

/**
 * A warning, not a refusal: the phone's stock figure may be old, so the server decides. `stock` is what the shop
 * holds of each product that is known here.
 */
export function stockWarning(values: Pick<GiFormValues, 'lines'>, stock: ReadonlyMap<string, number>): string | null {
  const over = issuedLines(values.lines).filter((line) => {
    const available = stock.get(line.productId);
    return available !== undefined && issuedQuantity(line) > available;
  });
  if (!over.length) return null;
  const first = over[0]!;
  const more = over.length > 1 ? ` and ${over.length - 1} more` : '';
  return `This phone shows ${stock.get(first.productId)} of ${first.label.split(' — ')[0]} here${more}: less than you are issuing.`;
}

/** Where a line of the request stands in the form: the server counts only the lines that were sent, and those are the ones with a quantity. */
export function placeOfIssued(lines: GiLineDraft[], index: number): number {
  const line = issuedLines(lines)[index];
  return line === undefined ? index : lines.indexOf(line);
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
      label: UNNAMED,
      soQty: 0,
      batch: '',
      issueQty: text(item.quantity),
      uom: text(item.uom),
      serialised: Array.isArray(item.serialNumbers),
      serials: Array.isArray(item.serialNumbers) ? (item.serialNumbers as string[]) : [],
    })),
    own: answersSent(payload.customFields),
  };
}

export type GoodsIssueBody = {
  giDate: string;
  shopId: string;
  issueType: IssueType;
  otherReason?: string;
  remarks?: string;
  items: Array<{ productId: string; quantity: number; uom: string; serialNumbers?: string[] }>;
  customFields?: Record<string, unknown>;
};

/** The body for `POST /goods-issues`: the same the web sends. The queue knows a document that it holds already by these very words, so their order stays as it is. */
export function goodsIssueBody(values: GiFormValues, own: readonly CompanyField[]): GoodsIssueBody {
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
    items: lines.map((line) => ({ productId: line.productId, quantity: issuedQuantity(line), uom: line.uom, ...(line.serialised ? { serialNumbers: line.serials ?? [] } : {}) })),
    ...ownBody(own, values.own),
  };
}
