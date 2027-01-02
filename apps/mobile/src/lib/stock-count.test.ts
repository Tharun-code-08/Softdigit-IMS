import { describe, expect, it } from 'vitest';
import {
  apiErrorCode,
  askRestToZero,
  canEditLine,
  clashesFromError,
  clashSummary,
  countedSoFar,
  countingOrder,
  countProgress,
  countTitle,
  difference,
  differingLines,
  inRecount,
  isCancellable,
  isCountable,
  isSubmittable,
  isYours,
  lacksSerials,
  linesMissingReason,
  mayCancel,
  missingReasonText,
  otherCounters,
  quantityProblem,
  quantityToSave,
  reasonsBody,
  reviewOrder,
  startsNow,
  toLookAt,
  toStocktake,
  unsavedLines,
  varianceTotals,
  withReasonForRest,
  type StocktakeItem,
} from './stock-count';

const line = (over: Partial<StocktakeItem> = {}): StocktakeItem => ({
  id: 'i1',
  productId: 'p1',
  productCode: 'A100',
  description: 'Rice 1kg',
  uom: 'BAG',
  countedQty: 0,
  expectedQty: null,
  counted: false,
  countedAt: null,
  countedById: null,
  notes: null,
  recountRequired: false,
  flag: null,
  isSerialised: false,
  serialNumbers: [],
  ...over,
});

const raw = (over: Record<string, unknown> = {}) => ({
  id: 'i1',
  productId: 'p1',
  countedQty: '4',
  expectedQty: null,
  countedAt: null,
  countedById: null,
  recountRequired: false,
  product: { productCode: 'A100', description: 'Rice 1kg', isSerialised: false },
  ...over,
});

describe('reading a count from the API', () => {
  it('keeps a hidden system quantity hidden instead of turning it into 0', () => {
    const count = toStocktake({ id: 's1', status: 'COUNTING', items: [raw()] });
    expect(count.items[0]!.expectedQty).toBeNull();
    // A real zero is a zero: the system holds nothing.
    expect(toStocktake({ id: 's1', items: [raw({ expectedQty: '0' })] }).items[0]!.expectedQty).toBe(0);
    expect(toStocktake({ id: 's1', items: [raw({ expectedQty: '12.5' })] }).items[0]!.expectedQty).toBe(12.5);
  });

  it('counts a line as counted by countedAt, not by who counted it', () => {
    const counted = toStocktake({ id: 's1', items: [raw({ countedAt: '2026-12-18T10:00:00Z', countedById: null })] });
    expect(counted.items[0]!.counted).toBe(true);
    // Sent back for a recount: the API clears countedAt but a person may still be named elsewhere.
    const sentBack = toStocktake({ id: 's1', items: [raw({ countedAt: null, countedById: 'u1', recountRequired: true })] });
    expect(sentBack.items[0]!.counted).toBe(false);
    expect(sentBack.items[0]!.recountRequired).toBe(true);
  });

  it('takes the totals from a summary row and counts a full count itself', () => {
    const summary = toStocktake({ id: 's1', status: 'COUNTING', lineCount: 4000, countedCount: 12 });
    expect(summary.items).toEqual([]);
    expect(countProgress(summary)).toEqual({ total: 4000, counted: 12, uncounted: 3988 });
    const full = toStocktake({ id: 's1', items: [raw({ countedAt: 'x' }), raw({ id: 'i2' })] });
    expect(countProgress(full)).toEqual({ total: 2, counted: 1, uncounted: 1 });
  });

  it('knows who counted a line and when, what they wrote, and only the names of the people', () => {
    const count = toStocktake({ id: 's1', scheduledDate: '2027-01-05T00:00:00.000Z', people: [{ id: 'ravi', name: 'Ravi', email: 'x' }], items: [raw({ countedAt: '2027-01-02T10:00:00Z', countedById: 'ravi', notes: 'Torn', approvalNote: 'Seen', product: { productCode: 'A', uom: 'KG' } }), raw({ id: 'i2', countedAt: 'x', countedById: 'me' })] });
    expect(count.items[0]).toMatchObject({ countedAt: '2027-01-02T10:00:00Z', countedById: 'ravi', notes: 'Torn', approvalNote: 'Seen', uom: 'KG' });
    expect([count.people, count.scheduledDate, otherCounters(count, 'me')]).toEqual([[{ id: 'ravi', name: 'Ravi' }], '2027-01-05T00:00:00.000Z', ['Ravi']]);
  });

  it('survives missing fields and a draft count that lists clashes', () => {
    const count = toStocktake({ id: 's1', clashes: [{ productId: 'p1', productCode: 'A100', description: '', sessionId: 's0', sessionNumber: 'SC-0', counted: false }] });
    expect(count.status).toBe('DRAFT');
    expect(count.items).toEqual([]);
    expect(count.clashes).toHaveLength(1);
    expect(toStocktake({ id: 's2' }).clashes).toEqual([]);
  });
});

describe('statuses', () => {
  it('lets a count be counted and submitted in draft, in progress and recount', () => {
    for (const s of ['DRAFT', 'COUNTING', 'REJECTED']) {
      expect(isCountable(s)).toBe(true);
      expect(isSubmittable(s)).toBe(true);
    }
    for (const s of ['PENDING_APPROVAL', 'APPROVED', 'POSTED', 'CANCELLED']) expect(isCountable(s)).toBe(false);
  });

  it('lets a count be cancelled until it is posted or already cancelled', () => {
    for (const s of ['DRAFT', 'COUNTING', 'REJECTED', 'PENDING_APPROVAL', 'APPROVED']) expect(isCancellable(s)).toBe(true);
    for (const s of ['POSTED', 'CANCELLED']) expect(isCancellable(s)).toBe(false);
  });

  it('lets those on the count and managers cancel it, and nobody else', () => {
    const count = { startedById: 'ravi', approvalAssigneeId: 'asha', assignedCounterIds: ['kumar'] };
    for (const id of ['ravi', 'asha', 'kumar']) expect(mayCancel(count, { id, role: 'WAREHOUSE_STAFF' })).toBe(true);
    expect(mayCancel(count, { id: 'me', role: 'WAREHOUSE_STAFF' })).toBe(false);
    for (const role of ['OWNER', 'ADMIN', 'INVENTORY_MANAGER']) expect(mayCancel(count, { id: 'me', role })).toBe(true);
    expect(mayCancel({ approvalAssigneeId: null }, { id: 'me', role: 'SALES' })).toBe(false);
  });

  it('is yours to count while it is open and you were asked, and starts at once only for you and not for a later day', () => {
    const count = { status: 'DRAFT', startedById: 'ravi', approvalAssigneeId: 'asha', assignedCounterIds: ['kumar'], scheduledDate: null as string | null };
    expect(['kumar', 'ravi', 'asha'].map((me) => isYours(count, me))).toEqual([true, false, false]);
    expect([isYours({ ...count, assignedCounterIds: [] }, 'ravi'), isYours({ ...count, status: 'POSTED' }, 'kumar')]).toEqual([true, false]);
    const on = (scheduledDate: string | null, me = 'kumar', status = 'DRAFT') => startsNow({ ...count, scheduledDate, status }, me, '2027-01-02');
    expect([on(null), on('2027-01-02T00:00:00.000Z'), on('2027-01-03T00:00:00.000Z'), on(null, 'ravi'), on(null, 'kumar', 'COUNTING')]).toEqual([true, true, false, false, false]);
  });

  it('names a count by its name, else its kind', () => {
    expect(countTitle({ name: 'Diwali stock', countType: 'FULL', categoryFilter: null })).toBe('Diwali stock');
    expect(countTitle({ name: '  ', countType: 'SPOT', categoryFilter: null })).toBe('Spot count');
    expect(countTitle({ name: null, countType: 'CATEGORY', categoryFilter: 'Grocery' })).toBe('Category count (Grocery)');
  });
});

describe('differences', () => {
  it('has no difference while the system quantity is hidden or the line is not counted', () => {
    expect(difference(line({ counted: true, countedQty: 5, expectedQty: null }))).toBeNull();
    expect(difference(line({ counted: false, countedQty: 0, expectedQty: 7 }))).toBeNull();
  });

  it('is counted minus system, to four decimals as in a guest house', () => {
    expect(difference(line({ counted: true, countedQty: 1.2346, expectedQty: 1.2345 }))).toBe(0.0001);
    expect(difference(line({ counted: true, countedQty: 7, expectedQty: 10 }))).toBe(-3);
    expect(difference(line({ counted: true, countedQty: 10.3, expectedQty: 10.1 }))).toBe(0.2);
    expect(difference(line({ counted: true, countedQty: 10, expectedQty: 10 }))).toBe(0);
  });

  it('lists only lines that really differ, and none while the quantities are hidden', () => {
    const hidden = [line({ id: 'a', counted: true, countedQty: 5, expectedQty: null })];
    expect(differingLines(hidden)).toEqual([]);
    const shown = [
      line({ id: 'a', counted: true, countedQty: 5, expectedQty: 5 }),
      line({ id: 'b', counted: true, countedQty: 4, expectedQty: 5 }),
      line({ id: 'c', counted: false, expectedQty: 5 }),
    ];
    expect(differingLines(shown).map((i) => i.id)).toEqual(['b']);
  });
});

describe('what there is to look at', () => {
  const rows = [
    line({ id: 'same', counted: true, countedQty: 5, expectedQty: 5 }), line({ id: 'short', counted: true, countedQty: 3, expectedQty: 5 }), line({ id: 'over', counted: true, countedQty: 6, expectedQty: 5 }), line({ id: 'nobody', expectedQty: 5 }),
  ];
  it('is what differs and what nobody has counted', () => {
    expect(varianceTotals(rows)).toEqual({ matched: 1, short: 1, over: 1, uncounted: 1 });
    expect(toLookAt(rows).map(({ id }) => id)).toEqual(['short', 'over', 'nobody']);
  });

  it('is a missing piece without its serial number, and not one that is too many', () => {
    const phone = { isSerialised: true, counted: true, expectedQty: 5 };
    expect([line({ ...phone, countedQty: 3, serialNumbers: ['A'] }), line({ ...phone, countedQty: 3, serialNumbers: ['A', 'B'] }), line({ ...phone, countedQty: 6 }), line({ ...phone, countedQty: 3, expectedQty: null })].map(lacksSerials)).toEqual([true, false, false, false]);
  });
});

describe('recount', () => {
  const items = [line({ id: 'a', recountRequired: true }), line({ id: 'b', counted: true, countedQty: 3 })];

  it('is on while any line was sent back, and then only those lines can be changed', () => {
    expect(inRecount(items)).toBe(true);
    expect(canEditLine({ status: 'REJECTED', items }, items[0]!)).toBe(true);
    expect(canEditLine({ status: 'REJECTED', items }, items[1]!)).toBe(false);
  });

  it('lets every line be changed when nothing was sent back, and none once submitted', () => {
    const plain = [line({ id: 'a' }), line({ id: 'b' })];
    expect(inRecount(plain)).toBe(false);
    expect(canEditLine({ status: 'COUNTING', items: plain }, plain[1]!)).toBe(true);
    expect(canEditLine({ status: 'PENDING_APPROVAL', items: plain }, plain[1]!)).toBe(false);
    expect(canEditLine({ status: 'POSTED', items: plain }, plain[1]!)).toBe(false);
  });

  it('puts the lines sent back first, then the ones still to count', () => {
    const rows = [
      line({ id: 'done', productCode: 'A', counted: true, countedQty: 1 }),
      line({ id: 'todo', productCode: 'B' }),
      line({ id: 'back', productCode: 'C', recountRequired: true }),
    ];
    expect(countingOrder(rows).map((i) => i.id)).toEqual(['back', 'todo', 'done']);
  });
});

describe('saving a typed quantity', () => {
  const fresh = line();
  const counted = line({ counted: true, countedQty: 7 });

  it('saves a number, accepting a decimal comma', () => {
    expect(quantityToSave('12', fresh)).toBe(12);
    expect(quantityToSave(' 1,5 ', fresh)).toBe(1.5);
    // 0 is a real count: nothing on the shelf.
    expect(quantityToSave('0', fresh)).toBe(0);
  });

  it('saves nothing for an empty, invalid or negative entry', () => {
    expect(quantityToSave('', fresh)).toBeNull();
    expect(quantityToSave('   ', fresh)).toBeNull();
    expect(quantityToSave('abc', fresh)).toBeNull();
    expect(quantityToSave('-2', fresh)).toBeNull();
  });

  it('saves nothing when the number is the one already saved, so the system figure is not retaken', () => {
    expect(quantityToSave('7', counted)).toBeNull();
    expect(quantityToSave('8', counted)).toBe(8);
    // An uncounted line holds 0, but typing 0 is still a count.
    expect(quantityToSave('0', line({ counted: false, countedQty: 0 }))).toBe(0);
  });

  it('says what is wrong only with what is no quantity', () => {
    expect([quantityProblem('8', counted), quantityProblem('7', counted), quantityProblem('0', fresh)]).toEqual([null, null, null]);
    for (const typed of ['', 'abc', '-2']) expect(quantityProblem(typed, counted)).toMatch(/0 if there is none/);
  });

  it('knows which lines are typed and not saved yet', () => {
    const items = [line({ id: 'a' }), line({ id: 'b', counted: true, countedQty: 7 }), line({ id: 'c' }), line({ id: 'd' }), line({ id: 'e' })];
    expect(unsavedLines(items, { a: '3', b: '7', c: '', e: '1.2.3' }).map((i) => i.id)).toEqual(['a', 'e']);
  });

  it('counts a scan on from what the person sees', () => {
    expect([countedSoFar(fresh, undefined), countedSoFar(counted, undefined), countedSoFar(counted, '10'), countedSoFar(counted, 'abc')]).toEqual([0, 7, 10, 7]);
  });

  it('takes no number that the server would refuse with all the others, such as a barcode', () => {
    expect([quantityToSave('8901234567890', line()), quantityProblem('8901234567890', line())]).toEqual([null, expect.stringMatching(/barcode/)]);
    expect([quantityToSave('999999999', line()), quantityProblem('999999999', line())]).toEqual([999_999_999, null]);
  });

  it('asks before the lines that nobody counted go in as 0', () => {
    expect(askRestToZero(1).message).toMatch(/^1 item has not been counted\. If you carry on, it is recorded as 0/);
    expect(askRestToZero(3)).toMatchObject({ title: 'Set the rest to 0?', tone: 'danger' });
    expect(askRestToZero(3).message).not.toMatch(/phone/);
    expect(askRestToZero(3, ['Ravi']).message).toMatch(/Ravi has counted here too\. Ask them first whether their phone has sent everything\.$/);
    expect(askRestToZero(3, ['Ravi', 'Asha']).message).toMatch(/Ravi and Asha have counted here too/);
  });

  it('searches the lines of a count by code or description', () => {
    const rows = [line({ id: 'a', productCode: 'RICE1', description: 'Basmati' }), line({ id: 'b', productCode: 'DAL2', description: 'Toor dal' })];
    expect(countingOrder(rows, 'basm').map((i) => i.id)).toEqual(['a']);
    expect(countingOrder(rows, 'DAL').map((i) => i.id)).toEqual(['b']);
    expect(countingOrder(rows, 'nothing')).toEqual([]);
  });
});

describe('approving with a reason for every difference', () => {
  const items = [
    line({ id: 'same', counted: true, countedQty: 5, expectedQty: 5 }),
    line({ id: 'short', counted: true, countedQty: 3, expectedQty: 5 }),
    line({ id: 'over', counted: true, countedQty: 6, expectedQty: 5 }),
  ];

  it('asks for a reason on each differing line and none on matches', () => {
    expect(linesMissingReason(items, {}).map((i) => i.id)).toEqual(['short', 'over']);
    expect(linesMissingReason(items, { short: 'DAMAGE' }).map((i) => i.id)).toEqual(['over']);
    expect(linesMissingReason(items, { short: 'DAMAGE', over: 'UNRECORDED_RECEIPT' })).toEqual([]);
    expect(missingReasonText(items, { short: 'DAMAGE' })).toBe('Give a reason for each difference. 1 item needs one: A100.');
    expect(missingReasonText(items, { short: 'DAMAGE', over: 'OTHER' })).toBeNull();
  });

  it('sends the reasons the API expects, one per differing line', () => {
    expect(reasonsBody(items, { short: 'DAMAGE', over: 'OTHER', same: 'OTHER' })).toEqual([
      { itemId: 'short', reason: 'DAMAGE' },
      { itemId: 'over', reason: 'OTHER' },
    ]);
  });

  it('gives the same reason to all that have none yet, and sends what was written beside it', () => {
    const all = withReasonForRest(items, { short: 'DAMAGE' }, 'OTHER');
    expect(all).toEqual({ short: 'DAMAGE', over: 'OTHER' });
    expect(reasonsBody(items, all, { short: ' Wet ', over: ' ' })).toEqual([{ itemId: 'short', reason: 'DAMAGE', note: 'Wet' }, { itemId: 'over', reason: 'OTHER' }]);
  });

  it('shows the biggest trouble first when reviewing', () => {
    const rows = [
      line({ id: 'match', productCode: 'A', counted: true, countedQty: 1, expectedQty: 1 }),
      line({ id: 'small', productCode: 'B', counted: true, countedQty: 1, expectedQty: 2, flag: 'NORMAL' }),
      line({ id: 'big', productCode: 'C', counted: true, countedQty: 0, expectedQty: 50, flag: 'LARGE' }),
    ];
    expect(reviewOrder(rows).map((i) => i.id)).toEqual(['big', 'small', 'match']);
  });
});

describe('reading the API refusing', () => {
  const clash = { productId: 'p1', productCode: 'A100', description: 'Rice', sessionId: 's0', sessionNumber: 'SC-0', counted: false };

  it('finds the error code in the API envelope', () => {
    expect(apiErrorCode({ error: { code: 'STOCK_COUNT_CLASH' } })).toBe('STOCK_COUNT_CLASH');
    expect(apiErrorCode({ code: 'X' })).toBe('X');
    expect(apiErrorCode(null)).toBeNull();
    expect(apiErrorCode('boom')).toBeNull();
  });

  it('reads the clashing products from a STOCK_COUNT_CLASH refusal only', () => {
    expect(clashesFromError({ error: { code: 'STOCK_COUNT_CLASH', details: { clashes: [clash] } } })).toEqual([clash]);
    expect(clashesFromError({ error: { code: 'STOCK_COUNT_CLASH' } })).toEqual([]);
    expect(clashesFromError({ error: { code: 'OTHER', details: { clashes: [clash] } } })).toBeNull();
    expect(clashesFromError(undefined)).toBeNull();
  });

  it('shortens a long list of clashing products', () => {
    const many = ['A', 'B', 'C', 'D', 'E'].map((productCode) => ({ ...clash, productCode }));
    expect(clashSummary(many)).toBe('A, B, C and 2 more');
    expect(clashSummary([clash, clash])).toBe('A100');
  });
});
