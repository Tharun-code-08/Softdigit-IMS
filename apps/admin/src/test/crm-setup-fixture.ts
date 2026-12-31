import type { CrmSetup, CrmShop, CrmStatusKind, SetupOverview } from '@/lib/crm-setup-api';

const status = (key: string, name: string, kind: CrmStatusKind) => ({ key, name, kind, active: true });
const source = (key: string, name: string) => ({ key, name, active: true });

/** The API's starter pack (apps/api/src/modules/crm/setup/crm-setup.schema.ts, STARTER_SETUP). */
export function setupFixture(over: Partial<CrmSetup> = {}): CrmSetup {
  return {
    pack: 'retail_starter',
    statuses: [
      status('new', 'New', 'NEW'),
      status('assigned', 'Assigned', 'WORKING'),
      status('attempting', 'Attempting contact', 'WORKING'),
      status('contacted', 'Contacted', 'WORKING'),
      status('qualified', 'Qualified', 'QUALIFIED'),
      status('nurturing', 'Nurturing', 'WORKING'),
      status('converted', 'Converted', 'CONVERTED'),
      status('not_suitable', 'Not suitable', 'CLOSED'),
      status('lost', 'Lost', 'CLOSED'),
    ],
    sources: [source('walk_in', 'Walk-in'), source('phone_call', 'Phone call'), source('referral', 'Referral'), source('exhibition', 'Exhibition'), source('excel_import', 'Excel import'), source('other', 'Other')],
    questions: [
      { key: 'need', label: 'Need is clear', needed: true },
      { key: 'budget', label: 'Budget given', needed: true },
      { key: 'needed_by', label: 'Delivery date given', needed: true },
      { key: 'decision_maker', label: 'Who decides', needed: false },
    ],
    fields: [],
    assignment: [],
    conversion: { keepSalesPerson: true, askGstin: true, startQuotation: false, customerGroupId: null },
    shopSeesAll: false,
    ownerMay: ['statuses', 'sources', 'fields', 'assignment'],
    features: { import: true, export: true, dashboard: true, quotations: true, comments: true, assistant: true, inbox: false, email: false, forms: false, hooks: false, googleLeads: false, metaLeads: false },
    whatsapp: { shopId: null, askBranch: false },
    ...over,
  };
}

const PRIYA = { id: 'priya', name: 'Priya S' };
export const SHOPS: CrmShop[] = [
  { id: 'chennai', name: 'Chennai branch', people: [{ id: 'arun', name: 'Arun M' }, PRIYA] },
  { id: 'madurai', name: 'Madurai branch', people: [{ id: 'karthik', name: 'Karthik R' }, PRIYA] },
];

/** A customer nobody has changed yet. */
export function overviewFixture(over: Partial<SetupOverview> = {}): SetupOverview {
  return { live: { version: 0, document: setupFixture(), publishedAt: null }, draft: null, versions: [], shops: SHOPS, customerGroups: [], ...over };
}
