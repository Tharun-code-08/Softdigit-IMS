/**
 * Changing a draft goods issue: the saved issue in the form of a new one (lib/goods-issue-form), and back again only what was changed. The server replaces all
 * lines at once, so each goes back whole. Pure rules, tested in issue-edit.test.ts.
 */
import { isSameText } from '@/lib/as-sent';
import type { OwnAnswers } from '@/lib/company-fields';
import type { FieldErrors } from '@/lib/errors';
import { goodsIssueProblems, issuedLines, issuedQuantity, needsReason, sameIssueLines, type GiLineDraft } from '@/lib/goods-issue-form';
import type { SameRules } from '@/lib/kit/form-values';
import { sameAnswers } from '@/lib/kit/own-answers';
import { lineName, UNNAMED } from '@/lib/queued-form';
import { addQuantity } from '@/lib/scan-add';

export type SavedIssueLine = { productId: string; quantity: number; uom: string; serialNumbers: readonly string[]; product?: { productCode: string; description: string; isSerialised?: boolean } | null };
type SavedIssue = { giDate: string; issueReason: string; otherReason: string | null; remarks: string | null; items: readonly SavedIssueLine[] };

/**
 * The fields of an issue that can be changed. Its shop stays. Its sales order, its storage area and the batches are words in the remarks, and no fields: so
 * they are one text here, as it was written.
 */
export type IssueEdit = { /** Also one that this app does not know. */ issueType: string; otherReason: string; giDate: string; remarks: string; lines: GiLineDraft[]; own: OwnAnswers };

/** The form knows a line by its product, so a product that stands on the issue twice is one line here, with all of it. */
function savedLines(items: readonly SavedIssueLine[], hasSerials: boolean): GiLineDraft[] {
  const lines = new Map<string, GiLineDraft>();
  for (const { productId, product, quantity, uom, serialNumbers } of items) {
    const before = lines.get(productId);
    lines.set(productId, before ? { ...before, issueQty: String(addQuantity(before.issueQty, quantity)), serials: [...(before.serials ?? []), ...serialNumbers] } : {
      productId, label: product ? lineName(product) : UNNAMED, soQty: 0, batch: '', issueQty: String(quantity), uom, serialised: hasSerials && product?.isSerialised === true, serials: [...serialNumbers],
    });
  }
  return [...lines.values()];
}

/** `own`: what it holds of the company's fields (lib/kit/own-answers). */
export const issueEdit = ({ giDate, issueReason, otherReason, remarks, items }: SavedIssue, own: OwnAnswers, { hasSerials }: { hasSerials: boolean }): IssueEdit => ({
  issueType: issueReason, otherReason: otherReason ?? '', giDate: giDate.slice(0, 10), remarks: remarks ?? '', lines: savedLines(items, hasSerials), own,
});

type IssueItem = { productId: string; quantity: number; uom: string; serialNumbers?: string[] };
/** The serial numbers go along also once they are switched off: what is left out is gone. */
const issueItems = (lines: GiLineDraft[]): IssueItem[] =>
  issuedLines(lines).map((line) => {
    const { productId, uom, serialised, serials = [] } = line;
    return { productId, quantity: issuedQuantity(line), uom, ...(serialised || serials.length > 0 ? { serialNumbers: serials } : {}) };
  });

export type IssuePatch = { giDate?: string; issueType?: string; otherReason?: string; remarks?: string; items?: IssueItem[] };
/** Only what was changed, and all of the lines as soon as one is another. `now`: the whole form. Without the company's own fields, which `ownBody` adds. */
export function issuePatch({ giDate, issueType, otherReason, remarks, lines }: Partial<IssueEdit>, now: Pick<IssueEdit, 'issueType' | 'otherReason'>): IssuePatch {
  return {
    ...(giDate ? { giDate } : {}),
    ...(issueType ? { issueType } : {}),
    // The server keeps the reason of before when it hears of none.
    ...(issueType || otherReason !== undefined ? { otherReason: needsReason(now.issueType) ? now.otherReason.trim() : '' } : {}),
    ...(remarks !== undefined ? { remarks: remarks.trim() } : {}),
    ...(lines ? { items: issueItems(lines) } : {}),
  };
}

/** What is wrong in the form. What nobody has touched is not looked at: the server took it once, from here or from somewhere that asks for less. */
export function issueEditProblems(shopId: string, values: IssueEdit, typed: Partial<IssueEdit>, today: string): FieldErrors {
  const wrong = goodsIssueProblems({ ...values, shopId }, today);
  const isReasonTouched = typed.issueType !== undefined || typed.otherReason !== undefined;
  return Object.fromEntries(Object.entries(wrong).filter(([name]) => (name.split('.')[0] === 'lines' ? typed.lines !== undefined : name !== 'otherReason' || isReasonTouched)));
}

/** For `same` of the form: as it is written, letter by letter. */
export const ISSUE_SAME: SameRules<IssueEdit> = { lines: sameIssueLines, own: sameAnswers };

const DECIMALS = 4;
/** What the server keeps of the lines. It gives them new ids at each save, and sends them in no fixed order. */
const keptLines = (lines: GiLineDraft[]): string =>
  JSON.stringify(issueItems(lines).map(({ productId, quantity, uom, serialNumbers = [] }) => JSON.stringify([productId, quantity.toFixed(DECIMALS), uom.trim().toUpperCase(), serialNumbers.map((serial) => serial.trim()).sort()])).sort());
/** For `stands` of the form: what was sent against the issue as it is read again. */
export const ISSUE_STANDS: SameRules<IssueEdit> = { lines: (one, other) => keptLines(one) === keptLines(other), own: sameAnswers, otherReason: isSameText, remarks: isSameText };

export const ISSUE_LABELS: Record<keyof IssueEdit, string> = { issueType: 'Issue type', otherReason: 'Reason', giDate: 'Issue date', remarks: 'Remarks', lines: 'Items', own: 'Additional fields' };
