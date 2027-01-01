import { describe, expect, it } from 'vitest';
import { listed, refusal } from './run-fixtures';
import {
  builtNotice, calculateRequest, deleteRunRequest, existingRunIn, extraMonths, extraProblems, extraRun, lastPaysFirst, leaverOf, leaverRun, runByIdPath, runOfMonth, SOMEBODY_ELSE, startMonthRequest, startMonths, startOtherRequest,
} from './run-start';

const asha = { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1' };
const bala = { id: 'e2', name: 'Bala Kumar', employeeCode: 'EMP-2' };

describe('starting the run of a month', () => {
  it('names the month, and that it is the own one of the Owner', () => {
    expect([startMonthRequest('2027-01', false).body, startMonthRequest('2027-01', true).body]).toEqual([{ periodYear: 2027, periodMonth: 1 }, { periodYear: 2027, periodMonth: 1, ownerOnly: true }]);
    expect(startMonths('2027-02-05')).toEqual({ min: '2026-01', max: '2028-12' });
  });

  it('opens the one that is there, whatever other runs the month has', () => {
    const runs = [listed({ id: 'l', type: 'LEAVER' }), listed({ id: 'own', ownerOnly: true }), listed({ id: 'x', type: 'EXTRA', ownerOnly: true }), listed({ id: 'hr', type: 'MONTHLY' })];
    expect([runOfMonth(runs, '2027-01', false)?.id, runOfMonth(runs, '2027-01', true)?.id, runOfMonth(runs, '2027-02', false)]).toEqual(['hr', 'own', undefined]);
  });

  it('reads the run that is there from either refusal, and only from that one', () => {
    const found = (code: string, details?: object) => existingRunIn(refusal(409, code, 'x', details));
    expect([found('DUPLICATE_RECORD', { recordId: 'r1', entity: 'PayrollRun' }), found('DUPLICATE_RECORD', { id: 'r2' }), found('DUPLICATE_RECORD', { run: { id: 'r3' } }), found('DUPLICATE_RECORD'), found('OWNER_ONLY', { id: 'r4' })]).toEqual(['r1', 'r2', 'r3', null, null]);
    expect(runByIdPath('r1')).toBe('/hr/payroll/runs/r1');
  });
});

describe('a leaver run', () => {
  const pays = [{ id: 'e1', payOpen: false }, { id: 'e2', payOpen: true }, { id: 'me', payOpen: true }].map((pay) => ({ ...pay, name: pay.id, lastDay: '2026-12-11', due: '2026-12-13' }));

  it('offers first whose pay is open, and nobody the own one', () => {
    expect(lastPaysFirst(pays, (id) => id === 'me').map(({ id }) => id)).toEqual(['e2', 'e1']);
  });

  it('is for the one who is chosen in the list, the one of the address, or somebody else', () => {
    const who = (chosen: string, person: typeof asha | null, more: Partial<Parameters<typeof leaverOf>[1]> = {}) => leaverOf({ chosen, person }, { listed: [{ id: 'e1' }], named: undefined, maySearch: true, ...more });
    expect(who('e1', null)).toMatchObject({ isElse: false, id: 'e1' });
    expect(who('', null)).toMatchObject({ isElse: false, id: undefined });
    expect(who(SOMEBODY_ELSE, bala)).toMatchObject({ isElse: true, id: 'e2' });
    // The address names somebody whose last pay is not in the list.
    expect([who('e2', null), who('e2', null, { named: bala })].map(({ isElse, id }) => [isElse, id])).toEqual([[true, undefined], [true, 'e2']]);
    expect(who('', null, { listed: [] })).toMatchObject({ isElse: true, id: undefined });
    // Without the right to see the staff only the list is left.
    expect(who('e2', bala, { maySearch: false })).toMatchObject({ isElse: false, id: undefined });
  });

  it('goes with a key, and without a month', () => {
    expect(startOtherRequest(leaverRun('e1'), 'k1')).toMatchObject({ path: '/payroll/runs', body: { type: 'LEAVER', employeeIds: ['e1'], key: 'k1' } });
  });
});

describe('an extra run', () => {
  it('is for a month since the start and the chosen people', () => {
    expect([extraMonths('2026-11', '2027-01-25'), extraMonths('2027-03', '2027-01-25')]).toEqual([['2027-01', '2026-12', '2026-11'], []]);
    const form = { month: '2026-12', people: [asha, bala], isHidden: false };
    expect([extraRun(form), extraRun({ ...form, isHidden: true })]).toEqual([{ type: 'EXTRA', periodYear: 2026, periodMonth: 12, employeeIds: ['e1', 'e2'] }, { type: 'EXTRA', periodYear: 2026, periodMonth: 12, employeeIds: ['e1', 'e2'], ownerOnly: true }]);
    expect([extraProblems(form), extraProblems({ ...form, month: '', people: [] })]).toEqual([{}, { month: 'Choose a month.', people: 'Choose at least one person.' }]);
  });
});

describe('calculating', () => {
  const gone = [{ employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', manualLines: 2 }, { employeeId: 'e2', name: 'Bala Kumar', employeeCode: 'EMP-2', manualLines: 0 }];

  it('says what it did, who was taken out with what was typed, and how many are left out', () => {
    expect(builtNotice({ created: 1 }, { isFull: true })).toEqual({ tone: 'success', title: 'Calculated for 1 person.' });
    expect(builtNotice({ created: 3, removed: [{ ...gone[1] }] }, { isFull: true, open: 2 }).message).toBe('Taken out of this run: Bala Kumar (EMP-2).\n2 people not calculated. The names and reasons are under Payslips.');
    expect(builtNotice({ created: 2, removed: gone, notCalculated: [{ employeeId: 'e3', name: 'Devi', employeeCode: 'EMP-3', reason: 'HOURLY' }] }, { isFull: false })).toEqual({
      tone: 'success', title: 'Payslips built for 2 people.', message: 'Taken out of this run: Asha Rao (EMP-1), together with 2 typed lines; Bala Kumar (EMP-2).\n1 person not calculated. The names and reasons are below.',
    });
  });

  it('waits longer than usual, and a draft is deleted by its id', () => {
    expect(calculateRequest('r1')).toMatchObject({ path: '/payroll/runs/r1/generate', timeoutMs: 120_000 });
    expect(deleteRunRequest('r1')).toMatchObject({ method: 'DELETE', path: '/payroll/runs/r1' });
  });
});
