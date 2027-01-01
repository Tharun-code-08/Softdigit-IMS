import { monthStart } from './pay-months';
import { assertGoesOn, assertSimpleRun, markInName, methodOfNewRun } from './run-method';

const [december, january, february] = ['2026-12', '2027-01', '2027-02'].map(monthStart);
const refusal = (code: string, message: string) => expect.objectContaining({ status: 409, response: { code, message } });

it('a file with everybody of a run says which run it is, and whether only the Owner may have it', () => {
  const mark = (more: Partial<Parameters<typeof markInName>[0]>, hasHidden = false) => markInName({ id: '7d1c-run', type: 'MONTHLY', ownerOnly: false, ...more }, hasHidden);
  expect([mark({}), mark({}, true), mark({ ownerOnly: true }), mark({ ownerOnly: true }, true)]).toEqual(['', '-with-hidden-pay', '-own', '-own']);
  expect([mark({ type: 'LEAVER' }), mark({ type: 'EXTRA' }, true), mark({ type: 'EXTRA', ownerOnly: true })]).toEqual(['-leaver-7d1c', '-extra-7d1c-with-hidden-pay', '-extra-7d1c-own']);
});

describe('payroll as it was, beside the new one', () => {
  it('makes the runs before the first month, and every run while there is no first month', () => {
    for (const isOn of [true, false]) {
      expect(methodOfNewRun(december, january, isOn)).toBe('SIMPLE');
      expect(methodOfNewRun(january, null, isOn)).toBe('SIMPLE');
    }
  });

  it('makes none from the first month on: the new one does, and nobody while that is switched off', () => {
    const paused = 'From January 2027 on the new payroll makes the runs, and it is switched off for your company at the moment.';
    for (const month of [january, february]) {
      expect(methodOfNewRun(month, january, true)).toBe('FULL');
      expect(() => methodOfNewRun(month, january, false)).toThrow(refusal('PAYROLL_PAUSED', paused));
    }
  });

  it('a run of the new one waits while that is switched off', () => {
    expect(() => assertGoesOn(true)).not.toThrow();
    expect(() => assertGoesOn(false)).toThrow(refusal('PAYROLL_PAUSED', 'The new payroll is switched off for your company at the moment, so this run waits.'));
  });

  it.each([
    ['LINES', 'USE_INPUTS', 'Bonuses and deductions of this run are typed under Inputs on the website.'],
    ['PAY', 'USE_PAYMENTS', 'Who was paid is recorded in the list of payments of this run on the website.'],
  ] as const)('changes no run of the new one: %s', (change, code, message) => {
    expect(() => assertSimpleRun({ method: 'FULL' }, change)).toThrow(refusal(code, message));
    expect(() => assertSimpleRun({ method: 'SIMPLE' }, change)).not.toThrow();
    expect(() => assertSimpleRun({}, change)).not.toThrow();
  });
});
