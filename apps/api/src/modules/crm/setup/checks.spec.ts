import { assertChecks } from './checks';
import { crmSetupSchema, STARTER_SETUP, type CrmSetup } from './crm-setup.schema';

const field = (key: string, label: string, type: 'text' | 'money') => ({ key, label, type, choices: [], active: true });
const setup = (checks: Partial<CrmSetup['checks'][number]>[]): CrmSetup =>
  crmSetupSchema.parse({
    ...STARTER_SETUP,
    fields: [field('site', 'Site address', 'text')],
    moreFields: { deal: [field('deposit', 'Deposit', 'money')], person: [], company: [] },
    checks: checks.map((one, i) => ({ key: `check_${i}`, of: 'deal', field: 'discount', is: 'at_most', value: 10, message: '', active: true, ...one })),
  });
const says = (work: () => void): string => { try { work(); } catch (error) { return (error as Error).message; } return ''; };

describe("the shop's own rules", () => {
  it('hold at the limit and say what is wrong past it', () => {
    const rules = setup([{}, { field: 'deposit', is: 'at_least', value: 500 }]);
    expect(says(() => assertChecks(rules, 'deal', { discount: 10, deposit: 500 }))).toBe('');
    expect(says(() => assertChecks(rules, 'deal', { discount: 10.5 }))).toBe('Discount (%) may be at most 10');
    expect(says(() => assertChecks(rules, 'deal', { deposit: '499.99' }))).toBe('Deposit may be at least 500');
  });

  it('say the words of the shop, and only for their own kind of record', () => {
    const rules = setup([{ of: 'lead', field: 'site', is: 'filled', value: null, message: 'Ask for the site first' }]);
    expect(says(() => assertChecks(rules, 'lead', { site: '' }))).toBe('Ask for the site first');
    expect(says(() => assertChecks(rules, 'lead', { site: 'Anna Nagar' }))).toBe('');
    expect(says(() => assertChecks(rules, 'deal', {}))).toBe('');
  });

  it('leave out an empty number, one that is switched off, and a field the person may not see', () => {
    expect(says(() => assertChecks(setup([{}]), 'deal', { discount: null }))).toBe('');
    expect(says(() => assertChecks(setup([{ active: false }]), 'deal', { discount: 90 }))).toBe('');
    expect(says(() => assertChecks(setup([{ of: 'lead', field: 'budget', is: 'filled', value: null }]), 'lead', {}, new Set(['budget'])))).toBe('');
  });

  it('cannot be written about a field that is not there, or with a limit for words', () => {
    expect(() => setup([{ field: 'nothing' }])).toThrow('which is not there');
    expect(() => setup([{ field: 'expected_on' }])).toThrow('holds no number');
    expect(() => setup([{ value: null }])).toThrow('Give the limit');
  });
});
