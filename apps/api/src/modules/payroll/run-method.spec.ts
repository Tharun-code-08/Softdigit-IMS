import { monthStart } from './pay-months';
import { assertMayCalculate, assertSimpleRun, methodOfNewRun } from './run-method';

const [december, january, february] = ['2026-12', '2027-01', '2027-02'].map(monthStart);
const refusal = (code: string, message: string) => expect.objectContaining({ status: 409, response: { code, message } });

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
    expect(() => assertMayCalculate(true)).not.toThrow();
    expect(() => assertMayCalculate(false)).toThrow(refusal('PAYROLL_PAUSED', 'The new payroll is switched off for your company at the moment, so this run waits.'));
  });

  it.each([
    ['STEP', 'RUN_NOT_READY', 'This run belongs to the new payroll. It can be calculated, but not sent for review yet.'],
    ['LINES', 'USE_INPUTS', 'Bonuses and deductions of this run are typed under Inputs on the website.'],
    ['PAY', 'USE_PAYMENTS', 'Who was paid is recorded in the list of payments of this run on the website.'],
  ] as const)('changes no run of the new one: %s', (step, code, message) => {
    expect(() => assertSimpleRun({ method: 'FULL' }, step)).toThrow(refusal(code, message));
    expect(() => assertSimpleRun({ method: 'SIMPLE' }, step)).not.toThrow();
    expect(() => assertSimpleRun({}, step)).not.toThrow();
  });
});
