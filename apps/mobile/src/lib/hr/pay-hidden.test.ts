import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { hiddenResult, hideEffects, orPayHidden, ownRunsFrom, showEffects, unfinishedRuns, unfinishedTitle, whatToFinish, whoSeesText } from './pay-hidden';

const today = '2027-01-05';
const run = (month: string, method: string) => ({ periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)), method });

describe('the own runs of the Owner', () => {
  it('start with the first month of the new payroll, or with a run that was made ahead', () => {
    expect([ownRunsFrom(null, today, []), ownRunsFrom('2027-01', today, undefined), ownRunsFrom('2027-02', today, []), ownRunsFrom('2027-02', today, [run('2027-02', 'FULL')]), ownRunsFrom('2027-02', today, [run('2027-02', 'SIMPLE')])]).toEqual([null, '2027-01', null, '2027-02', null]);
  });

  it('say who pays the person', () => {
    expect([whoSeesText(false, null), whoSeesText(true, '2027-01'), whoSeesText(true, null)]).toEqual([
      'You, HR, and everybody who sees salaries.', 'Only you. You pay this person with your own run.', 'Only you. No payroll run pays this person: you pay them yourself, outside payroll.',
    ]);
  });
});

describe('runs that are not finished', () => {
  const refusal = (details: object, code = 'RUN_NOT_FINISHED') => ({ response: { status: 409, data: { success: false, error: { code, message: 'x', details } } } });

  it('are named by the server, and by an older one only by their month', () => {
    expect(unfinishedRuns(refusal({ runs: [{ id: 'r1', month: '2026-12', type: 'LEAVER' }] }))).toEqual([{ id: 'r1', month: '2026-12', type: 'LEAVER' }]);
    expect(unfinishedRuns(refusal({ periods: ['2026-12'] }))).toEqual([{ month: '2026-12' }]);
    expect([unfinishedRuns(refusal({})), unfinishedRuns(refusal({ runs: [{ month: '2026-12' }] }, 'HR_NOT_AVAILABLE')), unfinishedRuns(new Error('x'))]).toEqual([null, null, null]);
  });

  it('are finished by approving those of the new payroll and paying those of before', () => {
    const [december, leaver] = [{ month: '2026-12' }, { id: 'r2', month: '2027-01', type: 'LEAVER' as const }];
    expect(whatToFinish([december], undefined)).toBe('Send it back to draft.');
    expect(whatToFinish([december], [run('2026-12', 'FULL')])).toBe('Send it back to draft, or approve it.');
    expect(whatToFinish([december], [run('2026-12', 'SIMPLE')])).toBe('Send it back to draft, or finish the payment.');
    expect(whatToFinish([december, leaver], [run('2026-12', 'SIMPLE')])).toBe('Send them back to draft. Or approve Leaver run of January 2027, and finish the payment of December 2026.');
    expect([unfinishedTitle('Asha', 1), unfinishedTitle('Asha', 2)]).toEqual(['Asha is in a run that is not finished', 'Asha is in runs that are not finished']);
  });
});

it('pay that is hidden now is an answer of its own, and any other failure is none', async () => {
  const refused = (code: string) => async () => Promise.reject({ response: { status: 403, data: { success: false, error: { code, message: 'x' } } } });
  expect([await orPayHidden(async () => '36000.00'), await orPayHidden(refused('PAY_HIDDEN'))]).toEqual(['36000.00', null]);
  await expect(orPayHidden(refused('FORBIDDEN'))).rejects.toBeDefined();
});

it('afterwards it says what was taken away', () => {
  expect(hiddenResult({ payHidden: true, removedFromDrafts: [{ runId: 'r1', period: '2026-12', manualLines: 2 }, { runId: 'r2', period: '2027-01', manualLines: 0 }], invitationCancelled: true })).toEqual({
    drafts: ['December 2026, together with 2 typed lines', 'January 2027'], invitation: 'The open invitation to the phone app was cancelled. You can invite this person again yourself.',
  });
  expect(hiddenResult({ payHidden: false, removedFromDrafts: [], invitationCancelled: false })).toEqual({ drafts: [], invitation: null });
});

it('what follows has the words of the website', () => {
  const website = readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr/employees/PayHiddenCard.tsx'), 'utf8');
  // Whoever reads it here is not on the website.
  const said = [...hideEffects('{name}', { ownRuns: null, inBooks: true }), ...hideEffects('{name}', { ownRuns: '2027-01', inBooks: false }), ...showEffects(null), ...showEffects('2027-01')];
  const sentences = said.flatMap((text) => text.replace(/ January 2027 is lost\.$/, '').match(/[^.]+\.?/g) ?? []).map((sentence) => sentence.trim().replace(/\.$/, '').replace('outside payroll', 'outside the website'));
  expect(sentences.filter((sentence) => !website.includes(sentence))).toEqual([]);
});
