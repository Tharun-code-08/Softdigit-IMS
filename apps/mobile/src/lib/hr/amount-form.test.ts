import { describe, expect, it } from 'vitest';
import { amountFields, amountInput, amountKinds, amountProblems, maternityRequest, newAmount, partsFor, withKey, wordInput, type AmountForm } from './amount-form';
import type { MoneyKind } from './input-types';
import type { PayPart } from './pay-types';

const MISSED = [{ month: '2026-11', employee: '2160.00', company: '2250.00' }];
const part = (id: string, more: Partial<PayPart> = {}): PayPart => ({ id, code: id, name: id, type: 'EARNING', isStatutory: false, isActive: true, kind: 'OTHER', ...more });
const typed = (kind: MoneyKind, more: Partial<AmountForm> = {}): AmountForm => ({ ...newAmount(kind, []), amount: '5000', reason: ' Diwali ', ...more });
const ofMonth = { employeeId: 'e1', month: '2027-01' };
const titles = (takes: readonly string[] | null, missed = MISSED) => amountKinds(takes, missed).map(({ value }) => value);

describe('what can be typed as an amount', () => {
  it('for a month: no notice pay and no gratuity, and PF only when some is missing', () => {
    expect([titles(null), titles(null, [])]).toEqual([['EARNING', 'DEDUCTION', 'ARREARS_BY_HAND', 'INCOME_TAX', 'COURT_ORDER', 'PF_MISSED'], ['EARNING', 'DEDUCTION', 'ARREARS_BY_HAND', 'INCOME_TAX', 'COURT_ORDER']]);
  });

  it('for a run of its own: what the server says that it takes', () => {
    expect(titles(['LEAVE_DAYS', 'NOTICE_PAY', 'GRATUITY', 'EARNING'])).toEqual(['EARNING', 'NOTICE_PAY', 'GRATUITY']);
  });

  it('with a part only one that is in use, has a kind and is of this type', () => {
    const parts = [part('bonus'), part('gone', { isActive: false }), part('open', { kind: null }), part('damage', { type: 'DEDUCTION', kind: 'DAMAGE' }), part('pf', { type: 'DEDUCTION', kind: 'OLD_STATUTORY' })];
    expect([partsFor(parts, 'EARNING'), partsFor(parts, 'DEDUCTION'), partsFor(parts, 'INCOME_TAX')].map((some) => some.map(({ id }) => id))).toEqual([['bonus'], ['damage'], []]);
  });
});

describe('an amount as it is sent', () => {
  it('has the part of an earning, and the run for which alone it counts', () => {
    expect(amountInput(typed('EARNING', { amount: '5000.' }), part('bonus'), ofMonth)).toEqual({ ...ofMonth, kind: 'EARNING', componentId: 'bonus', amount: '5000', reason: 'Diwali' });
    expect(amountInput(typed('GRATUITY'), undefined, { ...ofMonth, runId: 'l1' })).toEqual({ ...ofMonth, kind: 'GRATUITY', amount: '5000', runId: 'l1', reason: 'Diwali' });
    // A part that was chosen for an earning does not go with arrears.
    expect(amountInput(typed('ARREARS_BY_HAND', { componentId: 'bonus' }), undefined, ofMonth)).not.toHaveProperty('componentId');
  });

  it('of missed PF has no amount, and a consent only when the employee pays', () => {
    const missed = typed('PF_MISSED', { missedMonth: '2026-11', consentReference: ' C-7 ' });
    expect(amountInput(missed, undefined, ofMonth)).toEqual({ ...ofMonth, kind: 'PF_MISSED', missedMonth: '2026-11', paidBy: 'COMPANY', consentReference: null, reason: 'Diwali' });
    expect(amountInput({ ...missed, paidBy: 'EMPLOYEE' }, undefined, ofMonth)).toMatchObject({ paidBy: 'EMPLOYEE', consentReference: 'C-7' });
    expect([newAmount('EARNING', MISSED).missedMonth, newAmount('EARNING', [...MISSED, { ...MISSED[0], month: '2026-12' }]).missedMonth]).toEqual(['2026-11', '']);
  });

  it('goes with a key, as a hold and leaving somebody out do', () => {
    expect(withKey(wordInput('HOLD', ofMonth, ' Papers missing '), 'k1')).toMatchObject({ path: '/payroll/inputs', body: { ...ofMonth, kind: 'HOLD', reason: 'Papers missing', key: 'k1' } });
    expect(wordInput('LEAVE_OUT', ofMonth, 'x')).toEqual({ ...ofMonth, kind: 'LEAVE_OUT', reason: 'x' });
    expect(maternityRequest('e1', { version: 3, paidBy: 'ESI' })).toMatchObject({ path: '/payroll/employees/e1/maternity', body: { version: 3, paidBy: 'ESI' } });
  });
});

it('says what is missing, at the fields that are on the screen', () => {
  const problems = (kind: MoneyKind, more: Partial<AmountForm>, chosen?: PayPart) => Object.keys(amountProblems(typed(kind, more), chosen));
  expect([problems('EARNING', { amount: '0', reason: ' ' }), problems('EARNING', {}, part('bonus')), problems('INCOME_TAX', { amount: '' }), problems('PF_MISSED', { amount: '' }), problems('PF_MISSED', { missedMonth: '2026-11', paidBy: 'EMPLOYEE' })]).toEqual([
    ['componentId', 'amount', 'reason'], [], ['amount'], ['missedMonth'], ['consentReference'],
  ]);
  expect([amountFields({ kind: 'DEDUCTION', paidBy: 'COMPANY' }), amountFields({ kind: 'PF_MISSED', paidBy: 'EMPLOYEE' })]).toEqual([['componentId', 'amount', 'reason'], ['missedMonth', 'paidBy', 'consentReference', 'reason']]);
});
