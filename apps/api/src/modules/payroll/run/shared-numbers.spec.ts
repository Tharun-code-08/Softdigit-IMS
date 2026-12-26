import { type Numbers, sharedNumbers } from './shared-numbers';

const NONE = { account: null, upi: null, phone: null, pan: null, idNumber: null, uan: null, esiNumber: null };
const person = (name: string, more: Partial<Numbers>): Numbers => ({ id: name.toLowerCase(), name, ...NONE, ...more });
const named = (...names: string[]) => names.map((name) => ({ id: name.toLowerCase(), name }));

describe('numbers that two people share', () => {
  it('names everybody else who has the number, by name, and never the number', () => {
    const account = '500011112222';
    const shared = sharedNumbers([person('Chitra', { account }), person('Asha', { account }), person('Bala', { account }), person('Devi', { account: '600033334444' })]);
    const same = (...names: string[]) => [{ code: 'SAME_ACCOUNT', what: 'bank account', with: named(...names) }];
    expect(Object.fromEntries(shared)).toEqual({ asha: same('Bala', 'Chitra'), bala: same('Asha', 'Chitra'), chitra: same('Asha', 'Bala') });
  });

  it('compares each kind of number with its own kind only', () => {
    const all = { upi: 'x1', phone: '9876543210', pan: 'x2', idNumber: 'x3', uan: 'x4', esiNumber: 'x5' };
    expect(sharedNumbers([person('Asha', all), person('Bala', all)]).get('asha')!.map(({ code, what }) => `${code} ${what}`)).toEqual([
      'SAME_ACCOUNT UPI ID', 'SAME_PHONE mobile number', 'SAME_ID PAN', 'SAME_ID ID number', 'SAME_ID PF number', 'SAME_ID ESI number',
    ]);
    expect(sharedNumbers([person('Asha', { uan: '1234567890' }), person('Bala', { esiNumber: '1234567890' })]).size).toBe(0);
  });

  it('knows a number that is written in another way', () => {
    const areSame = (field: keyof typeof NONE, a: string, b: string) => sharedNumbers([person('Asha', { [field]: a }), person('Bala', { [field]: b })]).size === 2;
    expect([areSame('phone', '+91 98765-43210', '9876543210'), areSame('upi', 'Asha@Bank', 'asha@bank'), areSame('account', '5000 1111 2222', '500011112222')]).toEqual([true, true, true]);
  });

  it('says nothing about empty ones', () => {
    expect(sharedNumbers([person('Asha', { phone: '' }), person('Bala', { phone: '' }), person('Chitra', { account: ' ' }), person('Devi', { account: ' ' })]).size).toBe(0);
  });
});
