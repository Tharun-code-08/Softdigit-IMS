import { GstSupplyType } from '@prisma/client';
import { documentTaxTemplate, resolveDocumentTax, templateAccounts } from './document-tax';

const account = (id: string, isActive = true, isGroup = false) => ({ id, code: id.toUpperCase(), name: id, isActive, isGroup });
const template = (id: string, items: { component: string; account: ReturnType<typeof account> }[], isActive = true) => ({ id, name: id, isActive, items });
const rule = (over: Record<string, unknown>) => ({
  id: String(over.id),
  priority: 10,
  supply: 'ANY',
  partyRegistered: 'ANY',
  gstRegistrationId: null,
  partyStateCode: null,
  isActive: true,
  createdAt: new Date('2026-11-01T00:00:00Z'),
  category: null,
  ...over,
});

function db(rules: ReturnType<typeof rule>[], templates: ReturnType<typeof template>[] = []) {
  return {
    shop: {
      findFirst: jest.fn().mockResolvedValue({ id: 's1', taxId: '29AAACW1234K1Z9', gstRegistration: { id: 'reg-ka', gstin: '29AAACW1234K1Z9', stateCode: '29', isActive: true } }),
      findUnique: jest.fn().mockResolvedValue({ companyId: 'co-1' }),
    },
    gstRegistration: { findFirst: jest.fn() },
    taxRule: { findMany: jest.fn().mockResolvedValue(rules) },
    taxTemplate: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => templates.find((t) => t.id === where.id) ?? null) },
  };
}

const inState = template('in-state', [
  { component: 'CGST', account: account('out-cgst') },
  { component: 'SGST', account: account('out-sgst') },
  // An account switched off since: its component falls back to the default account.
  { component: 'CESS', account: account('old-cess', false) },
]);
const outOfState = template('out-of-state', [{ component: 'IGST', account: account('out-igst') }]);
const rules = [rule({ id: 'r-in', supply: 'INTRA_STATE', template: inState }), rule({ id: 'r-out', supply: 'INTER_STATE', priority: 20, template: outOfState })];

describe('document tax', () => {
  it("picks the template for the document's own supply, with the accounts that can take postings", async () => {
    const tax = await resolveDocumentTax(db(rules) as never, 'co-1', { kind: 'SALES', shopId: 's1', partyGstin: null });
    expect(tax).toMatchObject({ supply: GstSupplyType.INTRA_STATE, template: { id: 'in-state' }, accounts: { CGST: 'out-cgst', SGST: 'out-sgst' } });
    expect(tax.accounts.CESS).toBeUndefined();
    expect(tax.template?.components.find((c) => c.component === 'CESS')?.usable).toBe(false);
    // The document charged IGST (say a customer state read elsewhere): the out-of-state template, though the GSTIN states match.
    const charged = await resolveDocumentTax(db(rules) as never, 'co-1', { kind: 'SALES', shopId: 's1', partyGstin: '29AABCT1332L1ZL', supply: GstSupplyType.INTER_STATE });
    expect(charged).toMatchObject({ supply: GstSupplyType.INTER_STATE, template: { id: 'out-of-state' }, accounts: { IGST: 'out-igst' } });
  });

  it('gives no template, and so the default accounts, when no rule matches', async () => {
    expect(await documentTaxTemplate(db([]) as never, 's1', { kind: 'PURCHASE', supply: GstSupplyType.INTRA_STATE })).toEqual({ templateId: null, accounts: {} });
    expect(await documentTaxTemplate(db(rules) as never, 's1', { kind: 'SALES', supply: GstSupplyType.INTER_STATE })).toEqual({ templateId: 'out-of-state', accounts: { IGST: 'out-igst' } });
  });

  it("reads a recorded template's accounts (a credit note follows its invoice), skipping unusable ones", async () => {
    const d = db(rules, [inState]);
    expect(await templateAccounts(d as never, 'in-state')).toEqual({ CGST: 'out-cgst', SGST: 'out-sgst' });
    expect(await templateAccounts(d as never, null)).toEqual({});
    expect(await templateAccounts(d as never, 'gone')).toEqual({});
  });
});
