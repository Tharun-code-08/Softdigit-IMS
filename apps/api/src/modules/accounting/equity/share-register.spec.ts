import { ShareEntryKind } from '@prisma/client';
import { entryShapeProblem, issueFigures, positions, registerProblem, reversalOf, shareBalance, sharesHeld, type ShareMove } from './share-register';

const d = (value: string) => new Date(`${value}T00:00:00.000Z`);
let n = 0;
const move = (date: string, fromId: string | null, toId: string | null, shares: number, shareTypeId = 'eq'): ShareMove => ({ date: d(date), entryNumber: ++n, shareTypeId, fromId, toId, shares });
const none = new Map<string, number | null>();

describe('share register', () => {
  beforeEach(() => {
    n = 0;
  });

  it('works out who holds what, and what is in issue, from the entries', () => {
    const moves = [move('2026-04-01', null, 'asha', 6000), move('2026-04-01', null, 'ravi', 4000), move('2026-07-10', 'asha', 'meena', 1500), move('2026-09-30', 'ravi', null, 1000), move('2026-10-01', null, 'asha', 200, 'pref')];
    const { held, issued } = positions(moves);
    expect([sharesHeld(held, 'asha', 'eq'), sharesHeld(held, 'ravi', 'eq'), sharesHeld(held, 'meena', 'eq'), sharesHeld(held, 'asha', 'pref')]).toEqual([4500, 3000, 1500, 200]);
    expect([issued.get('eq'), issued.get('pref')]).toEqual([9000, 200]);
    // As it stood at the end of June: before the transfer and the buy-back.
    const june = positions(moves, d('2026-06-30'));
    expect([sharesHeld(june.held, 'asha', 'eq'), sharesHeld(june.held, 'meena', 'eq'), june.issued.get('eq'), june.issued.get('pref')]).toEqual([6000, 0, 10000, undefined]);
  });

  it('refuses shares leaving someone who does not hold them on that day', () => {
    const issue = move('2026-04-01', null, 'asha', 1000);
    expect(registerProblem([issue, move('2026-05-01', 'asha', 'ravi', 1000)], none)).toBeNull();
    expect(registerProblem([issue, move('2026-05-01', 'asha', 'ravi', 1001)], none)).toMatchObject({ problem: 'SHORT', holderId: 'asha', short: 1 });
    // A transfer dated before the shares were issued.
    expect(registerProblem([issue, move('2026-03-31', 'asha', 'ravi', 10)], none)).toMatchObject({ problem: 'SHORT', holderId: 'asha', short: 10 });
    // Ravi never held this class.
    expect(registerProblem([issue, move('2026-05-01', 'ravi', null, 1, 'eq')], none)).toMatchObject({ problem: 'SHORT', holderId: 'ravi' });
  });

  it('checks an entry dated in the past against what came after it', () => {
    const issue = move('2026-04-01', null, 'asha', 1000);
    const later = move('2026-08-01', 'asha', 'ravi', 800);
    // Entered last, dated in between: Asha would then be 300 short on 1 August.
    const backDated = move('2026-06-01', 'asha', 'meena', 500);
    const problem = registerProblem([issue, later, backDated], none);
    expect(problem).toMatchObject({ problem: 'SHORT', holderId: 'asha', short: 300 });
    expect(problem?.move).toBe(later);
  });

  it('takes entries of one day in the order they were made', () => {
    const issue = move('2026-04-01', null, 'asha', 100);
    const sameDay = move('2026-04-01', 'asha', 'ravi', 100);
    expect(registerProblem([sameDay, issue], none)).toBeNull();
  });

  it('refuses more shares in issue than the class authorises', () => {
    const authorised = new Map<string, number | null>([['eq', 10000]]);
    expect(registerProblem([move('2026-04-01', null, 'asha', 10000)], authorised)).toBeNull();
    expect(registerProblem([move('2026-04-01', null, 'asha', 6000), move('2026-05-01', null, 'ravi', 4001)], authorised)).toMatchObject({ problem: 'OVER_AUTHORISED', over: 1, authorised: 10000 });
    // A buy-back makes room again.
    expect(registerProblem([move('2026-04-01', null, 'asha', 10000), move('2026-05-01', 'asha', null, 500), move('2026-06-01', null, 'ravi', 500)], authorised)).toBeNull();
    // A transfer never counts against it.
    expect(registerProblem([move('2026-04-01', null, 'asha', 10000), move('2026-05-01', 'asha', 'ravi', 10000)], authorised)).toBeNull();
  });

  it('undoes an entry with one going the other way, unless the shares have moved on', () => {
    const issue = move('2026-04-01', null, 'asha', 1000);
    const undo = { ...reversalOf(issue), entryNumber: 99 };
    expect(undo).toMatchObject({ fromId: 'asha', toId: null, shares: 1000, date: d('2026-04-01') });
    const after = positions([issue, undo]);
    expect([sharesHeld(after.held, 'asha', 'eq'), after.issued.get('eq')]).toEqual([0, 0]);
    expect(registerProblem([issue, undo], none)).toBeNull();
    // Asha has since transferred 400 of them: the issue cannot be undone until that is.
    expect(registerProblem([issue, move('2026-06-01', 'asha', 'ravi', 400), undo], none)).toMatchObject({ problem: 'SHORT', holderId: 'asha', short: 400 });
  });

  it('says who each kind of entry names', () => {
    const { ISSUE, TRANSFER, BUYBACK } = ShareEntryKind;
    expect(entryShapeProblem({ kind: ISSUE, toId: 'a', shares: 10 })).toBeNull();
    expect(entryShapeProblem({ kind: ISSUE, shares: 10 })).toMatch(/names the shareholder the shares go to/);
    expect(entryShapeProblem({ kind: ISSUE, fromId: 'b', toId: 'a', shares: 10 })).toMatch(/no shareholder the shares come from/);
    expect(entryShapeProblem({ kind: BUYBACK, fromId: 'a', shares: 10 })).toBeNull();
    expect(entryShapeProblem({ kind: BUYBACK, toId: 'a', shares: 10 })).toMatch(/names the shareholder the shares come from/);
    expect(entryShapeProblem({ kind: TRANSFER, fromId: 'a', toId: 'b', shares: 10 })).toBeNull();
    expect(entryShapeProblem({ kind: TRANSFER, fromId: 'a', shares: 10 })).toMatch(/both shareholders/);
    expect(entryShapeProblem({ kind: TRANSFER, fromId: 'a', toId: 'a', shares: 10 })).toMatch(/two different/);
    expect(entryShapeProblem({ kind: ISSUE, toId: 'a', shares: 0 })).toMatch(/whole number/);
    expect(entryShapeProblem({ kind: ISSUE, toId: 'a', shares: 1.5 })).toMatch(/whole number/);
  });

  it('checks that distinctive numbers count the shares', () => {
    const entry = { kind: ShareEntryKind.ISSUE, toId: 'a', shares: 100 };
    expect(entryShapeProblem({ ...entry, distinctiveFrom: 1, distinctiveTo: 100 })).toBeNull();
    expect(entryShapeProblem({ ...entry, distinctiveFrom: 1, distinctiveTo: 99 })).toBe('Distinctive numbers 1 to 99 are 99 shares, not 100');
    expect(entryShapeProblem({ ...entry, distinctiveFrom: 1 })).toMatch(/both distinctive numbers/);
    expect(entryShapeProblem({ ...entry, distinctiveFrom: 100, distinctiveTo: 1 })).toMatch(/before the first/);
  });

  it('splits what an issue brings in between share capital and premium', () => {
    const atPar = issueFigures({ shares: 10000, faceValue: 10, pricePerShare: 10 });
    expect([atPar.capital.toFixed(2), atPar.amount.toFixed(2), atPar.premium.toFixed(2)]).toEqual(['100000.00', '100000.00', '0.00']);
    const atPremium = issueFigures({ shares: 2500, faceValue: '10', pricePerShare: '42.5' });
    expect([atPremium.capital.toFixed(2), atPremium.amount.toFixed(2), atPremium.premium.toFixed(2)]).toEqual(['25000.00', '106250.00', '81250.00']);
    expect(issueFigures({ shares: 100, faceValue: 10, pricePerShare: 8 }).premium.isNegative()).toBe(true);
  });

  it('reports each holding with its face value and share of the class, and the classes with what is unissued', () => {
    const moves = [move('2026-04-01', null, 'asha', 6000), move('2026-04-01', null, 'ravi', 3000), move('2026-07-10', 'asha', 'meena', 1500), move('2026-08-01', 'ravi', 'meena', 3000), move('2026-10-01', null, 'asha', 200, 'pref')];
    const types = [
      { id: 'eq', faceValue: 10, authorisedShares: 10000 },
      { id: 'pref', faceValue: 100, authorisedShares: null },
    ];
    const { rows, classes } = shareBalance(moves, types);
    const row = (holderId: string, shareTypeId: string) => rows.find((r) => r.holderId === holderId && r.shareTypeId === shareTypeId);
    expect([row('asha', 'eq')?.shares, row('asha', 'eq')?.faceValue.toFixed(2), row('asha', 'eq')?.percentOfClass]).toEqual([4500, '45000.00', '50.00']);
    expect(row('meena', 'eq')?.percentOfClass).toBe('50.00');
    // Ravi has nothing left, so he is not in the list.
    expect(row('ravi', 'eq')).toBeUndefined();
    expect(row('asha', 'pref')?.percentOfClass).toBe('100.00');
    expect(classes.map((c) => [c.shareTypeId, c.issued, c.authorised, c.unissued, c.paidUp.toFixed(2), c.holders])).toEqual([
      ['eq', 9000, 10000, 1000, '90000.00', 2],
      ['pref', 200, null, null, '20000.00', 1],
    ]);
    // As at the end of June, Ravi is still a member.
    expect(shareBalance(moves, types, d('2026-06-30')).rows.map((r) => [r.holderId, r.shares]).sort()).toEqual([
      ['asha', 6000],
      ['ravi', 3000],
    ]);
  });
});
