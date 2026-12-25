import { monthStart } from './pay-months';
import { assertSimpleMonth, assertSimpleRun } from './run-method';

const [december, january, february] = ['2026-12', '2027-01', '2027-02'].map(monthStart);
const refusal = (code: string, message: string) => expect.objectContaining({ status: 409, response: { code, message } });

describe('payroll as it was, beside the new one', () => {
  it('makes the runs before the first month, and every run while there is no first month', () => {
    for (const isOn of [true, false]) {
      expect(() => assertSimpleMonth(december, january, isOn)).not.toThrow();
      expect(() => assertSimpleMonth(january, null, isOn)).not.toThrow();
    }
  });

  it('makes none from the first month on, also while the new one is switched off', () => {
    const from = 'From January 2027 on the new payroll makes the runs';
    for (const month of [january, february]) {
      expect(() => assertSimpleMonth(month, january, true)).toThrow(refusal('RUN_NOT_READY', `${from}. They are not ready yet.`));
      expect(() => assertSimpleMonth(month, january, false)).toThrow(refusal('PAYROLL_PAUSED', `${from}, and it is switched off for your company at the moment.`));
    }
  });

  it.each([
    ['STEP', 'RUN_NOT_READY', 'This run belongs to the new payroll, which cannot change it yet.'],
    ['LINES', 'USE_INPUTS', 'Bonuses and deductions of this run are typed under Inputs on the website.'],
    ['PAY', 'USE_PAYMENTS', 'Who was paid is recorded in the list of payments of this run on the website.'],
  ] as const)('changes no run of the new one: %s', (step, code, message) => {
    expect(() => assertSimpleRun({ method: 'FULL' }, step)).toThrow(refusal(code, message));
    expect(() => assertSimpleRun({ method: 'SIMPLE' }, step)).not.toThrow();
    expect(() => assertSimpleRun({}, step)).not.toThrow();
  });
});
