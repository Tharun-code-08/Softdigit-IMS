import { describe, expect, it } from 'vitest';
import type { OfflineOperation } from '@/lib/offline-queue';
import { toStocktake, type Stocktake, type StocktakeItem } from '@/lib/stock-count';
import {
  asSent, asUnanswered, asWaitingRow, closedWords, documentsBefore, emptyEntry, heldBy, holdWords, isToLookFirst, laidOver, MOST_AT_ONCE, nextNumbers, openedSheet, openNumbers, packedSheet, sheetsToDrop, submitProblem, withAnswers, withChoice, withClashes, withDocuments,
  withEntered, withSavedItems, type CountEntry, type KeptNumber,
} from './count-sheet';

const AT = Date.parse('2027-01-02T04:30:00Z');
const MINUTE = 60_000;
const raw = (id: string, more: object = {}) => ({ id: `i-${id}`, productId: id, countedQty: '0', expectedQty: null, countedAt: null, countedById: null, serialNumbers: [], product: { productCode: id, description: `About ${id}`, uom: 'BAG', isSerialised: false }, ...more });
const countOf = (...items: object[]): Stocktake => toStocktake({ id: 'c1', sessionNumber: 'SC-0012', status: 'COUNTING', shopId: 'main', createdAt: '2027-01-01', items, people: [{ id: 'ravi', name: 'Ravi', email: 'left@out' }] });
const count = countOf(raw('rice'), raw('dal', { countedQty: '4', countedAt: '2027-01-02T04:00:00Z', countedById: 'ravi' }));
const itemOf = (of: Stocktake, id: string): StocktakeItem => of.items.find(({ productId }) => productId === id)!;
const empty = emptyEntry(count, 'Month-end count', { userId: 'me', companyId: 'A' });
const entered = (entry: CountEntry, id: string, quantity: number, at = AT) => withDocuments(withEntered(entry, itemOf(count, id), { quantity }, at), []);
const BY = { me: 'me', ahead: 0 };
const one = (entry: CountEntry): KeptNumber => entry.numbers[0]!;
const receipt = (more: Partial<OfflineOperation> = {}): OfflineOperation => ({ id: 'r1', owner: 'me:main', shopId: 'main', config: '', path: '/goods-receipts', payload: { items: [{ productId: 'rice', quantity: 24 }] }, state: 'pending', post: true, savedAt: AT - MINUTE, ...more });

describe('what is counted on this phone', () => {
  it('stands in the count at once, and the system quantity of the number before says nothing about it', () => {
    const named = countOf(raw('phone', { countedQty: '2', expectedQty: '5', countedAt: '2027-01-02T04:00:00Z', countedById: 'me' }), raw('rice'));
    const shown = laidOver(named, withEntered(empty, itemOf(named, 'phone'), { quantity: 5 }, AT), 'me');
    expect([itemOf(shown, 'phone').countedQty, itemOf(shown, 'phone').expectedQty, shown.countedCount]).toEqual([5, null, 1]);
    expect(laidOver(count, entered(empty, 'rice', 24), 'me')).toMatchObject({ countedCount: 2, lineCount: 2 });
    expect(laidOver(count, undefined, 'me')).toBe(count);
  });

  it('takes the place of the number before, and a note stays beside it', () => {
    const entry = entered(withEntered(entered(empty, 'rice', 24), itemOf(count, 'rice'), { notes: 'Two are torn' }, AT), 'rice', 25, AT + MINUTE);
    expect(entry.numbers).toHaveLength(1);
    expect(one(entry)).toMatchObject({ quantity: 25, notes: 'Two are torn', at: AT + MINUTE, state: 'waiting' });
  });

  it('goes out with its age and never with a time, as many as one request takes', () => {
    expect(asSent(one(entered(empty, 'rice', 24)), AT + 90 * 1000)).toEqual({ itemId: 'i-rice', countedQty: 24, secondsAgo: 90 });
    // A clock that was set back.
    expect(asSent(one(entered(empty, 'rice', 24)), AT - MINUTE).secondsAgo).toBe(0);
    expect(asSent(one(withEntered(empty, itemOf(count, 'rice'), { notes: '' }, AT)), AT)).toEqual({ itemId: 'i-rice', notes: '' });
    const many = { ...empty, numbers: Array.from({ length: 2 * MOST_AT_ONCE + 1 }, (_one, mark): KeptNumber => ({ ...one(entered(empty, 'rice', 1)), itemId: `i${mark}`, mark })) };
    const first = nextNumbers(many);
    expect([first.length, nextNumbers(many, new Set(first.map(({ mark }) => mark)))[0]?.mark]).toEqual([MOST_AT_ONCE, MOST_AT_ONCE]);
  });
});

describe('the documents before a number', () => {
  const before = (more: Partial<OfflineOperation>) => documentsBefore([receipt(more)], { shopId: 'main', productId: 'rice', at: AT }).length;
  it('are the own ones of this shop that hold the product, came before it and are to be posted', () => {
    expect([before({}), before({ state: 'conflict' }), before({ post: false }), before({ shopId: 'town' }), before({ savedAt: AT + 1 }), before({ state: 'done' }), before({ payload: { items: [{ productId: 'dal' }] } }), before({ payload: {} })]).toEqual([1, 1, 0, 0, 0, 0, 0, 0]);
  });

  const waiting = withDocuments(withEntered(empty, itemOf(count, 'rice'), { quantity: 24 }, AT), [receipt()]);
  const after = (rows: OfflineOperation[]) => withDocuments(waiting, rows);
  it('hold it until they are posted, and then go along by their id', () => {
    expect([nextNumbers(waiting), heldBy(one(waiting))]).toEqual([[], null]);
    const posted = after([receipt({ state: 'done', posted: true, documentId: 'gr-1' })]);
    expect(asSent(nextNumbers(posted)[0]!, AT).after).toEqual(['gr-1']);
    // The queue forgets what it has sent after a while.
    expect(withDocuments(posted, [])).toBe(posted);
  });

  it('say what has to be done with them', () => {
    const words = (rows: OfflineOperation[]) => { const held = heldBy(one(after(rows))); return held && holdWords(held).replace(/from .*?, which/, 'which'); };
    expect(words([receipt({ state: 'conflict' })])).toBe('Waits for your receipt which needs fixing.');
    expect(words([receipt({ state: 'done', documentId: 'gr-1', postError: 'No area' })])).toBe('Waits for your receipt which is only saved as a draft.');
    expect(words([])).toBe('Waits for your receipt which is not on this phone any more.');
    // Corrected, it stands under another key.
    expect(words([receipt({ id: 'r2', replaced: ['r1'], state: 'conflict' })])).toMatch(/needs fixing/);
    expect(nextNumbers(after([receipt({ id: 'r2', replaced: ['r1'] })]))).toEqual([]);
  });

  it('count for nothing once somebody has deleted them, and a draft that one number has waited for holds the next one too', () => {
    expect(nextNumbers(after([receipt({ state: 'done', discardedAt: AT })]))).toMatchObject([{ quantity: 24, after: [] }]);
    const rows = [receipt({ state: 'done', documentId: 'gr-1', postError: 'No area' })];
    const again = withDocuments(withEntered(after(rows), itemOf(count, 'rice'), { quantity: 25 }, AT + MINUTE), rows);
    expect(heldBy(one(again))).toMatchObject({ end: 'draft', id: 'gr-1' });
  });
});

describe('an answer', () => {
  const sent = entered(entered(empty, 'rice', 24), 'dal', 3);
  const answers = (...ends: Parameters<typeof withAnswers>[2]) => withAnswers(sent, sent.numbers, ends, BY);
  it('takes away what was saved, and leaves what nobody has answered for', () => {
    expect(answers({ itemId: 'i-rice', end: 'saved' }).numbers.map(({ code }) => code)).toEqual(['dal']);
  });

  it('keeps the words where a number was not taken, but not where it is the same one anyway', () => {
    const lineOf = (countedQty: number) => ({ ...itemOf(count, 'dal'), countedQty });
    const older = answers({ itemId: 'i-dal', end: 'older', message: 'Counted again later by Ravi: 4', item: lineOf(4) }, { itemId: 'i-rice', end: 'refused', message: 'A quantity can have at most 3 decimals' });
    expect(older.numbers).toMatchObject([{ state: 'refused', words: 'A quantity can have at most 3 decimals' }, { state: 'older' }]);
    expect(older.numbers[1]?.words).toMatch(/^Counted again later by Ravi: 4\. Your 3 from .* was not taken\.$/);
    expect(answers({ itemId: 'i-dal', end: 'older', message: 'x', item: lineOf(3) }).numbers.map(({ code }) => code)).toEqual(['rice']);
    // What is over does not keep the count from being submitted.
    expect(openNumbers(older).map(({ code }) => code)).toEqual(['rice']);
    expect(older.numbers.map((number) => asWaitingRow(older, number).state)).toEqual(['conflict', 'done']);
  });

  it('about a number that was typed anew meanwhile leaves the new one', () => {
    const onTheWay = asUnanswered(sent, new Set(sent.numbers.map(({ mark }) => mark)));
    const typed = entered(onTheWay, 'rice', 25, AT + MINUTE);
    expect(typed.numbers.find(({ code }) => code === 'rice')?.tried).toEqual([24]);
    const line = { ...itemOf(count, 'rice'), countedQty: 24, countedAt: '2027-01-02T04:30:20Z' };
    const left = withAnswers(typed, sent.numbers, [{ itemId: 'i-rice', end: 'saved', item: line }], BY).numbers.find(({ code }) => code === 'rice');
    expect([left?.quantity, left?.saw, left?.tried, left?.unanswered]).toEqual([25, '2027-01-02T04:30:20Z', undefined, undefined]);
  });

  it('that it has taken the place of a number nobody here knew of is told, and of one of the same person they are asked', () => {
    const before = { quantity: 9, at: '2027-01-02T04:20:00.000Z', by: 'Ravi' };
    const line = { ...itemOf(count, 'rice'), counted: true, countedQty: 24, countedAt: '2027-01-02T04:30:01.000Z' };
    const after = (more: object, entry = sent) => withAnswers(entry, entry.numbers, [{ itemId: 'i-rice', end: 'saved', item: line, before: { ...before, byId: 'ravi', ...more } }], BY);
    expect(after({}).told).toEqual([expect.stringMatching(/^rice: Ravi counted 9 at .* Your 24 from .* is later, so it counts\.$/)]);
    expect(after({ quantity: 24 }).told).toEqual([]);
    const twice = after({ byId: 'me' }).numbers.find(({ code }) => code === 'rice');
    expect(twice).toMatchObject({ state: 'twice', quantity: 24, theirs: { quantity: 9 } });
    // The server does not have it any more, so to keep it is to send it again, as of then.
    const kept = withChoice(after({ byId: 'me' }), 'i-rice', false);
    expect(asSent(nextNumbers(kept).find(({ code }) => code === 'rice')!, AT)).toEqual({ itemId: 'i-rice', countedQty: 9, secondsAgo: 600 });
    expect(nextNumbers(withChoice(after({ byId: 'me' }), 'i-rice', true)).find(({ code }) => code === 'rice')?.quantity).toBe(24);
    // Its own one, whose answer was lost.
    const tried = { ...sent, numbers: sent.numbers.map((number) => ({ ...number, tried: [9] })) };
    expect(after({ byId: 'me' }, tried).numbers.map(({ code }) => code)).toEqual(['dal']);
  });

  it('that another count holds a product stops only that one', () => {
    const clash = { productId: 'rice', productCode: 'RICE', sessionNumber: 'SC-0009' };
    const left = withClashes(sent, [clash]);
    expect(left && nextNumbers(left).map(({ code }) => code)).toEqual(['dal']);
    expect(left?.numbers[0]?.words).toBe('RICE is being counted in SC-0009.');
    expect(withClashes(sent, [{ ...clash, productId: 'other' }])).toBeNull();
  });
});

describe('before something is sent or submitted', () => {
  it('the count is read for what has waited, and now and then for all', () => {
    const numbers = entered(empty, 'rice', 24).numbers;
    const looks = (readAgo: number, countedAgo: number) => isToLookFirst(numbers, AT + countedAgo - readAgo, AT + countedAgo);
    expect([looks(2 * MINUTE, 0), looks(2 * MINUTE, 2 * MINUTE), looks(1000, 2 * MINUTE), looks(6 * MINUTE, 0), isToLookFirst(numbers, undefined, AT)]).toEqual([false, true, false, true, true]);
  });

  it('nothing may wait', () => {
    expect([submitProblem(undefined), submitProblem(empty)]).toEqual([null, null]);
    expect(submitProblem(entered(empty, 'rice', 24))).toMatch(/^1 number waits on this phone\. Without it the line would go in as 0\. Try again/);
    // The receipt before it is still on its way.
    expect(submitProblem(withDocuments(withEntered(empty, itemOf(count, 'rice'), { quantity: 24 }, AT), [receipt()]))).toMatch(/Your receipt from .* has to be sent first/);
    expect(submitProblem(withAnswers(entered(empty, 'rice', 24), entered(empty, 'rice', 24).numbers, [{ itemId: 'i-rice', end: 'again' }], BY))).toMatch(/needs you first/);
  });

  it('a count that is over says so', () => {
    expect([closedWords('SC-0012', 'CANCELLED'), closedWords('SC-0012', 'undefined')]).toEqual(['SC-0012 was cancelled.', 'SC-0012 is not being counted any more.']);
  });
});

describe('the sheet on the phone', () => {
  it('is the count as it was read, and short', () => {
    const text = packedSheet(count, AT);
    expect(openedSheet(text)).toEqual({ readAt: AT, count });
    const full = countOf(...Array.from({ length: 940 }, (_one, index) => raw(`6f9619ff-8b86-4d01-b42d-00cf4fc9${String(index).padStart(4, '0')}`, { id: `7c9e6679-7425-40de-944b-e07fc1f9${String(index).padStart(4, '0')}` })));
    expect(packedSheet(full, AT).length).toBeLessThan(300_000);
  });

  it('of another version, or broken, is none', () => {
    expect([openedSheet(null), openedSheet('{'), openedSheet('{"v":2}')]).toEqual([null, null, null]);
  });

  it('makes room: the oldest goes first, and one with numbers that wait goes last', () => {
    const sheet = (countId: string, readAt: number, more: object = {}) => ({ countId, readAt, bytes: 100_000, isInUse: false, ...more });
    expect(sheetsToDrop([sheet('a', 1), sheet('b', 2), sheet('c', 3), sheet('d', 4), sheet('e', 5)], 100_000)).toEqual(['a']);
    expect(sheetsToDrop([sheet('a', 1, { isInUse: true }), sheet('b', 2), sheet('c', 3)], 600_000)).toEqual(['b']);
  });

  it('takes what was answered, line by line', () => {
    const line = { ...itemOf(count, 'rice'), counted: true, countedQty: 24 };
    expect(withSavedItems(count, [line], 'COUNTING')).toMatchObject({ countedCount: 2, items: [{ countedQty: 24 }, { countedQty: 4 }] });
  });
});
