import { OpeningBalanceLedgerService } from '../opening-balances/opening-balance-ledger.service';
import { parseProfile } from './business-profile';
import { ONBOARDING_TASKS, blockedBy, isSatisfied, progressPercent, taskDefinition, type TaskState } from './onboarding-tasks';

const validProfile = {
  businessName: 'Green Leaf Traders',
  industry: 'Grocery',
  businessType: 'Kirana store',
  country: 'India',
  state: 'Karnataka',
  currency: 'INR',
  timeZone: 'Asia/Kolkata',
  locale: 'en-IN',
  address: { line1: '12 Market Road', city: 'Bengaluru', postalCode: '560001' },
  contact: { name: 'Asha Rao', email: 'Asha@Example.com', phone: '+91 98000 00001' },
  financialYearStartMonth: 4,
  tax: { regime: 'GST', registrationNumber: '', pricesIncludeTax: true, defaultRate: 5 },
};

describe('business profile', () => {
  it('accepts a complete profile and fills defaults', () => {
    const parsed = parseProfile(validProfile);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.contact.email).toBe('asha@example.com');
      expect(parsed.value.operations.costingMethod).toBe('AVERAGE');
    }
  });

  it('reports every missing or invalid field', () => {
    const parsed = parseProfile({ ...validProfile, businessName: '', currency: 'rupees', timeZone: 'Mars/Base', contact: { name: 'x', email: 'nope', phone: '1' } });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.issues.map((i) => i.path)).toEqual(expect.arrayContaining(['businessName', 'currency', 'timeZone', 'contact.email', 'contact.phone']));
  });

  it('checks the tax configuration', () => {
    const gstOutsideIndia = parseProfile({ ...validProfile, currency: 'USD' });
    expect(gstOutsideIndia.ok).toBe(false);
    const badGstin = parseProfile({ ...validProfile, tax: { ...validProfile.tax, registrationNumber: '29ABCDE1234F1Z9' } });
    expect(badGstin.ok).toBe(false);
    const noTaxWithRate = parseProfile({ ...validProfile, tax: { regime: 'NONE', defaultRate: 5 } });
    expect(noTaxWithRate.ok).toBe(false);
  });

  it('refuses unknown fields', () => {
    expect(parseProfile({ ...validProfile, isAdmin: true }).ok).toBe(false);
  });
});

describe('onboarding checklist', () => {
  const statuses = (entries: [string, TaskState][]) => new Map<string, TaskState>(entries);

  it('has unique keys and only depends on known tasks', () => {
    const keys = ONBOARDING_TASKS.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const task of ONBOARDING_TASKS) for (const dep of task.dependsOn) expect(keys).toContain(dep);
  });

  it('counts skipped optional tasks as satisfied, but never a skipped required one', () => {
    expect(isSatisfied(taskDefinition('import_products')!, 'SKIPPED')).toBe(true);
    expect(isSatisfied(taskDefinition('locations')!, 'SKIPPED')).toBe(false);
  });

  it('reports unmet dependencies', () => {
    const def = taskDefinition('import_opening_stock')!;
    expect(blockedBy(def, statuses([]))).toEqual(['import_products', 'locations']);
    expect(blockedBy(def, statuses([['import_products', 'SKIPPED'], ['locations', 'COMPLETED']]))).toEqual([]);
  });

  it('computes progress over all tasks', () => {
    expect(progressPercent(statuses([]))).toBe(0);
    expect(progressPercent(new Map(ONBOARDING_TASKS.map((t) => [t.key, 'COMPLETED' as TaskState])))).toBe(100);
  });
});

describe('opening balance journal rules', () => {
  it('adds an equity line that balances the entry', () => {
    const lines = OpeningBalanceLedgerService.withEquity({ accountType: 'CUSTOMER_RECEIVABLE', accountName: 'C1', customerId: 'c', debit: 250, credit: 0 });
    expect(lines[1]).toMatchObject({ accountType: 'OPENING_BALANCE_EQUITY', credit: expect.anything() });
    expect(() => OpeningBalanceLedgerService.assertBalanced(lines)).not.toThrow();
  });

  it('refuses unbalanced, two-sided or single-line journals', () => {
    expect(() => OpeningBalanceLedgerService.assertBalanced([{ accountType: 'CASH', accountName: 'x', debit: 10, credit: 0 }])).toThrow();
    expect(() => OpeningBalanceLedgerService.assertBalanced([{ accountType: 'CASH', accountName: 'x', debit: 10, credit: 0 }, { accountType: 'OPENING_BALANCE_EQUITY', accountName: 'e', debit: 0, credit: 9 }])).toThrow(/does not balance/);
    expect(() => OpeningBalanceLedgerService.assertBalanced([{ accountType: 'CASH', accountName: 'x', debit: 10, credit: 10 }, { accountType: 'OPENING_BALANCE_EQUITY', accountName: 'e', debit: 0, credit: 0 }])).toThrow();
  });
});
