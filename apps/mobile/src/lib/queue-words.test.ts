import { describe, expect, it } from 'vitest';
import type { OfflineOperation } from './offline-queue';
import { correctionRoute, elsewhereText, inOrder, queuedAbout, queuedAs, queuedProblems, queuedTitle, waitingText } from './queue-words';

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

  it('is counted', () => {
    expect([waitingText(0, 0), waitingText(1, 0), waitingText(3, 0)]).toEqual(['Everything entered on this device for this company has been sent.', '1 document not sent yet.', '3 documents not sent yet.']);
    expect([elsewhereText(0), elsewhereText(2)]).toEqual([null, '2 more are waiting in another company. Switch to it to send them.']);
  });

  it('is not all that can wait: what was done in the CRM is counted with it', () => {
    expect([waitingText(0, 1), waitingText(2, 3)]).toEqual(['1 thing from the CRM not sent yet.', '2 documents and 3 things from the CRM not sent yet.']);
  });
});
