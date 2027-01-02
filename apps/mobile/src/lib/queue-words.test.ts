import { describe, expect, it } from 'vitest';
import type { CountEntry } from './count-sheet';
import type { Step } from './crm/steps';
import type { OfflineOperation } from './offline-queue';
import { correctionRoute, inOrder, notSentLines, queuedAbout, queuedAs, queuedProblems, queuedTitle, refusedWords } from './queue-words';

const row = (more: Partial<OfflineOperation> = {}): OfflineOperation => ({ id: 'k1', owner: 'u:s1', shopId: 's1', config: '', path: '/goods-receipts', payload: { supplierName: 'Rao', items: [{}, {}] }, state: 'pending', ...more });
const MAIN = { id: 's1', shopName: 'Main shop' };
const TOWN = { id: 's2', shopName: 'Town shop' };

describe('a document that waits on this phone', () => {
  it('stands as what has to be done with it, the unfinished ones first', () => {
    const rows = [row({ id: 'sent', state: 'done' }), row({ id: 'draft', state: 'done', postError: 'No stock' }), row({ id: 'gone', state: 'done', discardedAt: 1 }), row({ id: 'waits' }), row({ id: 'fix', state: 'conflict' })];
    expect(inOrder(rows).map(({ id }) => id)).toEqual(['fix', 'waits', 'draft', 'sent', 'gone']);
    expect(rows.map(queuedAs)).toEqual(['sent', 'draft', 'deleted', 'waiting', 'fix']);
  });

  it('goes by its number once it has one', () => {
    expect(queuedTitle(row())).toBe('Goods receipt');
    expect(queuedTitle(row({ documentNumber: 'GR-118' }))).toBe('Goods receipt GR-118');
    // As an earlier version of the app kept the answer.
    expect(queuedTitle(row({ path: '/goods-issues', result: { success: true, data: { giNumber: 'GI-9' } } }))).toBe('Goods issue GI-9');
  });

  it('names its own shop for somebody with several', () => {
    expect(queuedAbout(row({ shopId: 's2' }), [MAIN, TOWN])).toBe('Rao · 2 lines · Town shop');
    expect(queuedAbout(row(), [MAIN])).toBe('Rao · 2 lines');
    // A finished one has kept only this of what was sent.
    expect(queuedAbout(row({ state: 'done', payload: {}, about: { name: 'Rao', lines: 2 } }), [MAIN])).toBe('Rao · 2 lines');
  });

  it('names a shop that is no longer theirs, once the shops of the company are known', () => {
    expect(queuedAbout(row({ shopId: 's2' }), [MAIN])).toBe('Rao · 2 lines');
    expect(queuedAbout(row({ shopId: 's2' }), [MAIN], [MAIN, TOWN])).toBe('Rao · 2 lines · Town shop');
  });

  it('says why it was refused, and each thing once', () => {
    const refusal = { message: 'Check the lines', fields: { 'items.0.quantity': 'Too many', supplierName: 'Check the lines' } };
    expect(queuedProblems(row({ state: 'conflict', error: 'Check the lines', refusal }))).toEqual(['Check the lines', 'Too many']);
    expect(queuedProblems(row({ state: 'done', postError: 'No stock', error: 'old' }))).toEqual(['No stock']);
    expect(queuedProblems(row({ state: 'done', error: 'old' }))).toEqual([]);
  });

  it('is corrected in its own form, with the order it is against', () => {
    expect(correctionRoute(row({ id: 'a b', payload: { purchaseOrderId: 'po1' } }))).toBe('/goods-receipts/new?queued=a%20b&poId=po1');
    expect(correctionRoute(row({ path: '/goods-issues' }))).toBe('/goods-issues/new?queued=k1');
  });

  it('is told of when it was refused, or saved without being posted', () => {
    expect(refusedWords(row({ state: 'conflict' }))).toBe('A goods receipt was not accepted.');
    expect(refusedWords(row({ path: '/goods-issues', state: 'done', documentNumber: 'GI-9', postError: 'No stock' }))).toBe('Goods issue GI-9 is saved as a draft, but it was not posted.');
  });
});

describe('the page "Not sent yet"', () => {
  const step: Step = { id: 's1', owner: 'u:c', companyId: 'c', kind: 'call', about: 'Meena', method: 'post', path: '/crm/leads/l1/calls', body: {}, savedAt: 1, state: 'pending' };
  const ids = (documents: OfflineOperation[], steps: Step[]) => notSentLines(documents, steps).map(({ id }) => id);

  it('has all that is unfinished on top, and what has been sent below it', () => {
    const documents = [row({ id: 'sent', state: 'done' }), row({ id: 'draft', state: 'done', postError: 'No stock' }), row({ id: 'gone', state: 'done', discardedAt: 1 }), row({ id: 'waits' })];
    expect(ids(documents, [step])).toEqual(['waits', 'draft', 'From the CRM', 's1', 'Finished', 'sent', 'gone']);
  });

  it('has the stock counts whose numbers wait, one line for each', () => {
    const entry: CountEntry = { companyId: 'A', userId: 'u', countId: 'c1', shopId: 's1', number: 'SC-0012', title: 'Full count', turn: 1, numbers: [], told: [] };
    expect(notSentLines([row()], [step], [entry]).map(({ kind, id }) => [kind, id])).toEqual([['document', 'k1'], ['title', 'Stock counts'], ['count', 'c1'], ['title', 'From the CRM'], ['step', 's1']]);
  });

  it('has no heading over nothing', () => {
    expect([ids([], []), ids([row()], []), ids([], [step])]).toEqual([[], ['k1'], ['From the CRM', 's1']]);
  });
});
