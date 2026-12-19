import { allocateReturn, parseCondition, sameIssueNumber, type OutstandingIssue } from './goods-issue-return-allocation';

const issue = (giItemId: string, giNumber: string, issued: number, returned = 0, over: Partial<OutstandingIssue> = {}): OutstandingIssue => ({
  giItemId, giNumber, giDate: '2026-12-18', issueType: 'Production', uom: 'KG', issued, returned, outstanding: issued - returned, ...over,
});
const label = () => 'Rice';

describe('allocateReturn', () => {
  it('2 kg issued, 0.4 kg back: fine, and 1.6 kg is still out', () => {
    const out = new Map([['rice', [issue('i1', 'GI-00001', 2)]]]);
    const r = allocateReturn([{ productId: 'rice', quantity: 0.4 }], out, label);
    expect(r.problems.size).toBe(0);
    expect(r.allocations).toEqual([expect.objectContaining({ giItemId: 'i1', quantity: 0.4 })]);
  });

  it('never returns more than issued minus earlier returns', () => {
    const out = new Map([['rice', [issue('i1', 'GI-00001', 2, 1.7)]]]);
    const r = allocateReturn([{ productId: 'rice', quantity: 0.4 }], out, label);
    expect(r.allocations).toEqual([]);
    expect(r.problems.get(0)).toContain('only 0.3 KG of Rice is still out');
  });

  it('splits a return over several issues, newest first, and exactly to the milli-unit (no float drift)', () => {
    const out = new Map([['rice', [issue('new', 'GI-00002', 0.1), issue('old', 'GI-00001', 0.3)]]]);
    const r = allocateReturn([{ productId: 'rice', quantity: 0.4 }], out, label);
    expect(r.allocations.map((a) => [a.giItemId, a.quantity])).toEqual([['new', 0.1], ['old', 0.3]]);
  });

  it('two lines of one product share what is out (a good part and a damaged part)', () => {
    const out = new Map([['rice', [issue('i1', 'GI-00001', 1)]]]);
    const r = allocateReturn([{ productId: 'rice', quantity: 0.7 }, { productId: 'rice', quantity: 0.4 }], out, label);
    expect(r.allocations).toHaveLength(1);
    expect(r.problems.get(1)).toContain('only 0.3 KG');
  });

  it('a line that names an issue goes back against that issue only, in any spelling of its number', () => {
    const out = new Map([['rice', [issue('a', 'GI-00002', 5), issue('b', 'GI-00001', 1)]]]);
    const r = allocateReturn([{ productId: 'rice', quantity: 0.5, giRef: 'gi 1' }], out, label);
    expect(r.allocations[0]).toMatchObject({ giItemId: 'b' });
    const wrong = allocateReturn([{ productId: 'rice', quantity: 3, giRef: 'GI-1' }], out, label);
    expect(wrong.problems.get(0)).toContain('only 1 KG of Rice is still out on GI-1');
    const none = allocateReturn([{ productId: 'rice', quantity: 1, giRef: 'GI-9' }], out, label);
    expect(none.problems.get(0)).toContain('was not issued on GI-9');
  });

  it('says so when nothing was issued at all', () => {
    const r = allocateReturn([{ productId: 'rice', quantity: 1 }], new Map(), label);
    expect(r.problems.get(0)).toContain('nothing of Rice was issued from this warehouse');
  });
});

describe('sameIssueNumber and parseCondition', () => {
  it('matches a number written short, and one with the month in it', () => {
    expect(sameIssueNumber('GI-12', 'GI-00012')).toBe(true);
    expect(sameIssueNumber('12', 'GI-202605-00012')).toBe(true);
    expect(sameIssueNumber('GI-13', 'GI-00012')).toBe(false);
  });
  it('reads the slip\'s condition codes and plain words', () => {
    expect(['G', 'O', 'D', 'E', 'good', 'opened but usable', 'damaged', 'expired', '?', ''].map(parseCondition)).toEqual(['GOOD', 'OPENED', 'DAMAGED', 'EXPIRED', 'GOOD', 'OPENED', 'DAMAGED', 'EXPIRED', null, null]);
  });
});
