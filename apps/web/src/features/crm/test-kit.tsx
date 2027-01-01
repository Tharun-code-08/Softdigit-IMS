import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { Mock } from 'vitest';
import { useAuthStore } from '@/store/authStore';
import type { Meeting } from './meetings/hooks';
import type { Figures, Performance } from './targets/hooks';
import type { CustomerParts, Deal, DealDetail, Lead, LeadDetail, OrganisationDetail, PersonDetail, Setup, Task } from './types';

/** Made-up answers of the CRM API for the tests of its pages, and the frame they are shown in. */

export const ME = 'u-priya';
export const SHOP = { id: 's-chennai', name: 'Chennai branch' };
export const OTHER_SHOP = { id: 's-madurai', name: 'Madurai branch' };
export const SALES_RIGHTS = ['crm_lead:read', 'crm_lead:write', 'crm_lead:convert', 'crm_lead:quote'];

const NO_NEEDS = { value: false, expectedOn: false, products: false, quotation: false, approval: false };

export const setup = (more: Partial<Setup['document']> = {}, mayChange: Setup['mayChange'] = []): Setup => ({
  version: 3,
  publishedAt: null,
  mayChange,
  document: {
    pack: 'retail_starter',
    packVersion: 1,
    statuses: [
      { key: 'new', name: 'New', kind: 'NEW', active: true },
      { key: 'assigned', name: 'Assigned', kind: 'WORKING', active: true },
      { key: 'attempting', name: 'Attempting contact', kind: 'WORKING', active: true },
      { key: 'contacted', name: 'Contacted', kind: 'WORKING', active: true },
      { key: 'qualified', name: 'Qualified', kind: 'QUALIFIED', active: true },
      { key: 'nurturing', name: 'Nurturing', kind: 'WORKING', active: true },
      { key: 'converted', name: 'Converted', kind: 'CONVERTED', active: true },
      { key: 'lost', name: 'Lost', kind: 'CLOSED', active: true },
    ],
    sources: [{ key: 'walk_in', name: 'Walk-in', active: true }, { key: 'phone_call', name: 'Phone call', active: true }, { key: 'excel_import', name: 'Excel import', active: true }, { key: 'fair', name: 'Old fair', active: false }],
    questions: [{ key: 'need', label: 'Need is clear', needed: true }, { key: 'budget', label: 'Budget given', needed: true }, { key: 'decision_maker', label: 'Who decides', needed: true }],
    fields: [{ key: 'visit', label: 'Wants a visit', type: 'yes_no', choices: [], active: true }],
    assignment: [],
    conversion: { keepSalesPerson: true, askGstin: true, startQuotation: false, customerGroupId: null },
    shopSeesAll: false,
    customerMoney: false,
    cleanup: { closedLeadMonths: null },
    loyalty: { pointsPer100: 0, expiryMonths: null, referralPoints: 0, startsOn: null },
    visits: { keepPlaceDays: 90 },
    service: { hours: { URGENT: 4, HIGH: 9, NORMAL: 18, LOW: 45 } },
    moreFields: { deal: [], person: [], company: [] },
    checks: [],
    ownerMay: [],
    scoring: { points: { saidNeed: 20, saidBudget: 20, saidWhen: 15, soon: 25, business: 10, askedPrice: 10, onlyLooking: -20 }, hotFrom: 60, warmFrom: 30 },
    features: { aiScore: false, aiChat: false, import: true, export: true, dashboard: true, quotations: true, comments: true, assistant: true, inbox: false, email: false, forms: false, hooks: false, googleLeads: false, metaLeads: false, marketplaces: false, deals: false, automations: false, reportBuilder: false, campaigns: false, care: false, insights: false, meetings: false, booking: false, loyalty: false, visits: false, serviceDesk: false, articles: false, leadCampaigns: false, emailCampaigns: false, automationEmails: false, series: false, siteChat: false },
    automations: [],
    pipelines: [{ key: 'sales', name: 'Sales', active: true, stages: [
      { key: 'new', name: 'New', kind: 'OPEN', chance: 10, active: true, needs: NO_NEEDS }, { key: 'quoted', name: 'Quoted', kind: 'OPEN', chance: 40, active: true, needs: NO_NEEDS },
      { key: 'won', name: 'Won', kind: 'WON', chance: 100, active: true, needs: NO_NEEDS }, { key: 'lost', name: 'Lost', kind: 'LOST', chance: 0, active: true, needs: NO_NEEDS },
    ] }],
    lostReasons: [{ key: 'price', name: 'Price too high', active: true }, { key: 'other', name: 'Other', active: true }],
    whatsapp: { shopId: null, askBranch: false, campaignRate: null, campaignsADay: 250 },
    dealApproverId: null,
    dealRules: [],
    staffReports: [],
    dashboardBoxes: [],
    ...more,
  },
});

export const lead = (more: Partial<Lead> = {}): Lead => ({
  id: 'l-ravi', contactId: 'c-ravi', name: 'Ravi Kumar', phone: '+91 90000 12345', email: null, city: 'Chennai', organisation: 'Sri Lakshmi Interiors', gstin: null, customerId: null,
  need: '20 office chairs', productGroup: null, quantity: '20', budget: '75000', neededBy: null, answers: {}, statusKey: 'contacted', statusKind: 'WORKING', statusAt: '2026-12-29T04:00:00.000Z', closedReason: null,
  sourceKey: 'walk_in', latestSourceKey: 'walk_in', owner: { id: ME, name: 'Priya S' }, shop: SHOP, enquiryAt: '2026-12-28T04:42:00.000Z', nextFollowUpAt: null, convertedAt: null, createdAt: '2026-12-28T04:42:00.000Z', ...more,
});

export const detail = (more: Partial<LeadDetail> = {}): LeadDetail => ({
  ...lead(),
  questions: [{ key: 'need', label: 'Need is clear', needed: true, answered: true }, { key: 'budget', label: 'Budget given', needed: true, answered: true }, { key: 'decision_maker', label: 'Who decides', needed: true, answered: false }],
  permissions: [{ channel: 'PHONE', purpose: 'ENQUIRY', state: 'YES', reason: 'Agreed', at: '2026-12-28T04:42:00.000Z' }, { channel: 'WHATSAPP', purpose: 'PROMOTION', state: 'UNKNOWN', reason: 'Not asked', at: null }],
  knownElsewhere: false, otherLeads: [], manages: false, undo: null,
  steps: { new: '2026-12-28T04:42:00.000Z', contacted: '2026-12-29T04:00:00.000Z' },
  timeline: [], ...more,
});

export const deal = (more: Partial<Deal> = {}): Deal => ({
  id: 'd-chairs', title: 'Twenty chairs', pipelineKey: 'sales', stageKey: 'new', stageKind: 'OPEN', value: '30000', expectedOn: '2027-01-15', lostReason: null, lostNote: null,
  stageAt: '2026-12-29T04:00:00.000Z', closedAt: null, createdAt: '2026-12-29T04:00:00.000Z', leadId: 'l-ravi', nextFollowUpAt: null,
  owner: { id: ME, name: 'Priya S' }, shop: SHOP, contact: { id: 'c-ravi', name: 'Ravi Kumar', phone: '+91 90000 12345', organisation: 'Sri Lakshmi Interiors' }, ...more,
});

export const dealDetail = (more: Partial<DealDetail> = {}): DealDetail => ({
  ...deal(),
  items: [{ id: 'i-1', productId: 'p-chair', name: 'Office chair', quantity: '20', price: '1500' }],
  events: [{ id: 'e-1', type: 'CREATED', stageName: 'New', stageKind: 'OPEN', fromStageKey: null, chance: 10, data: {}, actor: 'Priya S', createdAt: '2026-12-29T04:00:00.000Z' }],
  people: [],
  quotations: [],
  approval: null,
  ...more,
});

const none = { total: 0, open: 0, worth: null, items: [] };
export const parts = (more: Partial<CustomerParts> = {}): CustomerParts => ({ leads: none, deals: none, chats: null, quotations: none, orders: none, complaints: none, care: none, money: null, ...more });
export const person = (more: Partial<PersonDetail> = {}): PersonDetail => ({
  id: 'c-ravi', name: 'Ravi Kumar', phone: '+91 90000 12345', email: null, city: 'Chennai', createdAt: '2026-12-28T04:42:00.000Z', organisation: { id: 'o-sri', name: 'Sri Lakshmi Interiors', mayOpen: true },
  customer: null, isCustomer: false, shop: SHOP, owner: null, permissions: detail().permissions, knownElsewhere: false, manages: false, parts: parts(), ...more,
});
export const company = (more: Partial<OrganisationDetail> = {}): OrganisationDetail => ({
  id: 'o-sri', name: 'Sri Lakshmi Interiors', gstin: null, gstinWrong: false, city: 'Chennai', createdAt: '2026-12-28T04:42:00.000Z', shop: SHOP, parent: null, branches: [],
  people: [{ id: 'c-ravi', name: 'Ravi Kumar', phone: '+91 90000 12345', email: null, isCustomer: false }], manages: false, parts: parts(), ...more,
});

export const page = <T,>(items: T[], total = items.length) => ({ items, total, page: 1, limit: 25 });
export const refusal = (status: number, code: string, message: string, details?: object) => Object.assign(new Error(message), { response: { status, data: { success: false, error: { code, message, details } } } });

/** Signs somebody in. `config` is what `/me/config` said, or null before it is there. */
export function signIn({ role = 'SALES', permissions = SALES_RIGHTS, shops = [SHOP], config = null }: { role?: string; permissions?: string[]; shops?: { id: string; name: string }[]; config?: object | null } = {}) {
  useAuthStore.setState({
    initialized: true, accessToken: 'token',
    user: { id: ME, companyId: 'co-1', shopId: shops[0]?.id ?? null, email: 'priya@shop.test', name: 'Priya S', role, permissions, shops: shops.map((one) => ({ id: one.id, shopNumber: one.id, shopName: one.name })) },
    meConfig: config && { userId: ME, etag: null, data: { version: 1, modules: {}, sidebar: [], preferences: {}, ...config } },
  } as never);
}

export const task = (more: Partial<Task> = {}): Task => ({
  id: 't-cards', title: 'Collect visiting cards', note: null, dueAt: '2026-12-29T11:30:00.000Z', repeat: 'NONE', doneAt: null, createdAt: '2026-12-28T04:42:00.000Z',
  assignee: { id: ME, name: 'Priya S' }, createdBy: { id: ME, name: 'Priya S' }, shop: SHOP, about: null, mayDelete: true, ...more,
});

export const meeting = (more: Partial<Meeting> = {}): Meeting => ({
  id: 'm-hall', title: 'Look at the hall', startsAt: '2026-12-29T11:30:00.000Z', endsAt: '2026-12-29T12:00:00.000Z', place: 'Hall 2', link: null, note: null, state: 'PLANNED', outcome: null,
  host: { id: ME, name: 'Priya S' }, shop: SHOP, about: { kind: 'lead', id: 'l-ravi', name: 'Ravi Kumar' }, booked: false, colleagues: [], people: [], ...more,
});

const against = (now = 0, target: number | null = null) => ({ now, target });
export const figuresOf = (more: Partial<Figures> = {}): Figures => ({ wonValue: against(), dealsWon: against(), newLeads: against(), calls: against(), callsToday: against(), forecast: 0, ...more });
export function performance(more: Partial<Performance> = {}): Performance {
  return { month: '2026-12', running: true, deals: true, undated: 0, total: figuresOf(), people: [], teams: [], ...more };
}

/** What the cards on a page ask for besides the page itself. A test that is about them answers them itself. */
const BESIDES: [RegExp, unknown][] = [[/^\/crm\/tasks$/, page([])], [/^\/crm\/shops\/[^/]+\/staff$/, []], [/^\/crm\/deals\/[^/]+\/comments$/, []], [/^\/crm\/(leads|deals)\/[^/]+\/comments\/people$/, []], [/^\/crm\/erasures$/, []], [/^\/crm\/meetings$/, []], [/^\/crm\/meetings\/people$/, []], [/^\/crm\/visits$/, []], [/^\/crm\/performance$/, performance()], [/^\/crm\/my-dashboard$/, { boxes: null }]];

type Answers = Record<string, unknown>;
/** Makes a mocked `api.get` answer by address; a function gets the query, an Error is thrown, and an unknown address fails. */
export function answerGet(get: Mock, answers: Answers) {
  get.mockImplementation(async (url: string, options?: { params?: Record<string, unknown> }) => {
    const beside = url in answers ? undefined : BESIDES.find(([address]) => address.test(url));
    if (beside) return { data: { success: true, data: beside[1] } };
    if (!(url in answers)) throw new Error(`no answer for ${url}`);
    const answer = typeof answers[url] === 'function' ? (answers[url] as (params: Record<string, unknown>) => unknown)(options?.params ?? {}) : answers[url];
    if (answer instanceof Error) throw answer;
    return { data: { success: true, data: answer } };
  });
}
export const ok = (data: unknown) => ({ data: { success: true, data } });

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname + search}</output>;
}

/** Shows a page at an address. Every other address shows only itself. */
export function show(path: string, routes: Record<string, ReactNode>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>{Object.entries(routes).map(([at, element]) => <Route key={at} path={at} element={element} />)}<Route path="*" element={null} /></Routes>
        <Address />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
