import { Prisma } from '@prisma/client';
import { pickRule, type RankedRule, ruleFits, ruleTerms, type RuleLine } from './bank-rules';

const D = (v: number) => new Prisma.Decimal(v);
const rule = (r: Partial<RankedRule> & { id: string }): RankedRule => ({
  bankAccountId: null,
  side: 'ANY',
  matchText: '',
  amountMin: null,
  amountMax: null,
  priority: 100,
  isActive: true,
  createdAt: new Date('2026-11-01T00:00:00.000Z'),
  ...r,
});
const line = (l: Partial<RuleLine> = {}): RuleLine => ({ bankAccountId: 'hdfc', side: 'OUT', amount: D(59), description: 'CHRG: SMS ALERT CHARGES QTR', reference: null, ...l });

describe('bank rules', () => {
  it('reads the words a rule looks for, ignoring case, spacing and repeats', () => {
    expect(ruleTerms(' chrg ,  SMS   alert,, Chrg ')).toEqual(['CHRG', 'SMS ALERT']);
    expect(ruleTerms('')).toEqual([]);
    expect(ruleTerms(null)).toEqual([]);
  });

  it('fits a line on its words, side, amount and bank account', () => {
    const charges = rule({ id: 'r1', side: 'OUT', matchText: 'chrg, charges', amountMax: D(500) });
    expect(ruleFits(charges, line())).toBe(true);
    // Narration words are matched across spacing differences, and the reference counts too.
    expect(ruleFits(charges, line({ description: 'NEFT', reference: 'CHRG-2211' }))).toBe(true);
    expect(ruleFits(rule({ id: 'r', matchText: 'sms alert' }), line({ description: 'CHRG SMS   ALERT' }))).toBe(true);
    expect(ruleFits(charges, line({ side: 'IN' }))).toBe(false);
    expect(ruleFits(charges, line({ amount: D(500.01) }))).toBe(false);
    expect(ruleFits(charges, line({ amount: D(500) }))).toBe(true);
    expect(ruleFits(rule({ id: 'r', matchText: 'chrg', amountMin: D(100) }), line())).toBe(false);
    expect(ruleFits(charges, line({ description: 'UPI-ACME TRADERS' }))).toBe(false);
    expect(ruleFits(rule({ id: 'r', matchText: 'chrg', bankAccountId: 'icici' }), line())).toBe(false);
    expect(ruleFits(rule({ id: 'r', matchText: 'chrg', bankAccountId: 'hdfc' }), line())).toBe(true);
    // A rule without words would catch everything: it fits nothing.
    expect(ruleFits(rule({ id: 'r', matchText: ' , ' }), line())).toBe(false);
  });

  it('picks the first active rule that fits, by priority then age', () => {
    const older = rule({ id: 'older', matchText: 'chrg', createdAt: new Date('2026-10-01T00:00:00.000Z') });
    const newer = rule({ id: 'newer', matchText: 'chrg' });
    const first = rule({ id: 'first', matchText: 'sms', priority: 10 });
    const off = rule({ id: 'off', matchText: 'chrg', priority: 1, isActive: false });
    expect(pickRule([newer, older, first, off], line())?.id).toBe('first');
    expect(pickRule([newer, older, off], line())?.id).toBe('older');
    expect(pickRule([off], line())).toBeNull();
    expect(pickRule([newer], line({ description: 'INT.PD' }))).toBeNull();
  });
});
