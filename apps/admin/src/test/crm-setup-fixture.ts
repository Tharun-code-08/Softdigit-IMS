import type { CrmSetup, CrmShop, CrmStatusKind, SetupOverview } from '@/lib/crm-setup-api';

const status = (key: string, name: string, kind: CrmStatusKind) => ({ key, name, kind, active: true });
const source = (key: string, name: string) => ({ key, name, active: true });

const NO_NEEDS = { value: false, expectedOn: false, products: false, quotation: false, approval: false };

/** The API's starter pack (apps/api/src/modules/crm/setup/crm-setup.schema.ts, STARTER_SETUP). */
export function setupFixture(over: Partial<CrmSetup> = {}): CrmSetup {
  return {
    pack: 'retail_starter',
    packVersion: 1,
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
    moreFields: { deal: [], person: [], company: [] },
    checks: [],
    hidden: [],
    layouts: [],
    assignment: [],
    conversion: { keepSalesPerson: true, askGstin: true, startQuotation: false, customerGroupId: null },
    shopSeesAll: false,
    customerMoney: false,
    cleanup: { closedLeadMonths: null },
    service: { hours: { URGENT: 4, HIGH: 9, NORMAL: 18, LOW: 45 } },
    emailOffers: { aDay: 200 },
    loyalty: { pointsPer100: 0, expiryMonths: null, referralPoints: 0, startsOn: null },
    visits: { keepPlaceDays: 90 },
    ownerMay: ['statuses', 'sources', 'fields', 'assignment'],
    scoring: { points: { saidNeed: 20, saidBudget: 20, saidWhen: 15, soon: 25, business: 10, askedPrice: 10, onlyLooking: -20 }, hotFrom: 60, warmFrom: 30 },
    ai: { about: '', marks: { company: true, mistake: true, junk: true }, monthlyRuns: 2000, askLimit: 6, quietHours: 4, firstTemplate: null },
    features: { aiScore: false, aiChat: false, import: true, export: true, dashboard: true, quotations: true, comments: true, assistant: true, inbox: false, email: false, forms: false, hooks: false, googleLeads: false, metaLeads: false, marketplaces: false, deals: false, automations: false, reportBuilder: false, campaigns: false, care: false, insights: false, meetings: false, booking: false, loyalty: false, visits: false, serviceDesk: false, articles: false, leadCampaigns: false, emailCampaigns: false, automationEmails: false, series: false, siteChat: false },
    automations: [],
    workingHours: { days: [1, 2, 3, 4, 5, 6], from: '09:30', to: '19:00', holidays: [] },
    pipelines: [{ key: 'sales', name: 'Sales', active: true, stages: [
      { key: 'new', name: 'New', kind: 'OPEN', chance: 10, active: true, needs: NO_NEEDS }, { key: 'quoted', name: 'Quoted', kind: 'OPEN', chance: 40, active: true, needs: NO_NEEDS },
      { key: 'won', name: 'Won', kind: 'WON', chance: 100, active: true, needs: NO_NEEDS }, { key: 'lost', name: 'Lost', kind: 'LOST', chance: 0, active: true, needs: NO_NEEDS },
    ] }],
    lostReasons: [{ key: 'price', name: 'Price too high', active: true }],
    whatsapp: { shopId: null, askBranch: false, campaignRate: null, campaignsADay: 250 },
    dealApproverId: null,
    dealRules: [],
    staffReports: ['month', 'funnel', 'money', 'won_lost', 'lost_reasons', 'expected', 'sources', 'conversion', 'salesperson', 'first_answer', 'lead_age'],
    dashboardBoxes: ['month', 'funnel'],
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
  return { live: { version: 0, document: setupFixture(), publishedAt: null }, draft: null, versions: [], shops: SHOPS, customerGroups: [], templates: [], connections: [], emailTemplates: [], aiUse: [], packs: [], ...over };
}
