import { describe, expect, it } from 'vitest';
import { reorderQuestion, reorderWords, type ReorderRun } from './reorder-check';

const request = (id: string, lines: number) => ({ id, requestNumber: `MR-${id}`, shopId: 's1', lines });
const run = (more: Partial<ReorderRun> = {}): ReorderRun => ({ requests: [], checked: 5, skippedOpen: 0, ...more });

describe('checking the stock levels', () => {
  it('opens the one request that was made', () => {
    expect(reorderWords(run({ requests: [request('7', 4)] }))).toEqual({ text: '1 request made, with 4 products. Look at it and send it for approval.', opens: '7' });
    expect(reorderWords(run({ requests: [request('7', 1), request('8', 2)] }))).toEqual({ text: '2 requests made, one for each shop: MR-7, MR-8. Look at them and send them for approval.', opens: null });
  });

  it('says why nothing was made', () => {
    expect(reorderWords(run({ checked: 0 })).text).toMatch(/No product has a reorder quantity yet/);
    expect([reorderWords(run({ skippedOpen: 3 })).text, reorderWords(run({ skippedOpen: 1 })).text]).toEqual(['Nothing new. 3 products are asked for or ordered already.', 'Nothing new. 1 product is asked for or ordered already.']);
    expect(reorderWords(run()).text).toMatch(/above its minimum/);
  });

  it('asks about the shop that is shown, or says that it is about all of them', () => {
    expect([reorderQuestion({ shop: 'Town', isEvery: false }).title, reorderQuestion({ isEvery: true }).title, reorderQuestion({ isEvery: false }).title]).toEqual(['Check stock levels in Town?', 'Check stock levels in all your shops?', 'Check stock levels?']);
    expect(reorderQuestion({ isEvery: true }).message).toMatch(/^For each of them/);
  });
});
