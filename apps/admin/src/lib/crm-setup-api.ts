import type { HiddenRole } from './crm-hidden';
import type { LayoutRole, PageCard } from './crm-layouts';
import { api, unwrap } from './api';

export type CrmStatusKind = 'NEW' | 'WORKING' | 'QUALIFIED' | 'CONVERTED' | 'CLOSED';
export type CrmStatus = { key: string; name: string; kind: CrmStatusKind; active: boolean };
export type CrmSource = { key: string; name: string; active: boolean };
export type CrmQuestion = { key: string; label: string; needed: boolean; ask?: string };
export type CrmFieldType = 'text' | 'number' | 'date' | 'yes_no' | 'choice' | 'money' | 'phone' | 'email' | 'link' | 'calculated' | 'person' | 'product' | 'file';
export type CrmField = { key: string; label: string; type: CrmFieldType; choices: string[]; formula?: string; active: boolean };
export type CrmMoreOf = 'deal' | 'person' | 'company';
export type CrmMoreFieldType = Exclude<CrmFieldType, 'calculated' | 'person' | 'product' | 'file'>;
export type CrmMoreField = { key: string; label: string; type: CrmMoreFieldType; choices: string[]; active: boolean };
export type CrmCheckOf = 'lead' | CrmMoreOf;
/** A rule for what may be saved. `value` is the limit; none for what only has to be filled in. */
export type CrmCheck = { key: string; of: CrmCheckOf; field: string; is: 'filled' | 'at_most' | 'at_least'; value: number | null; message: string; active: boolean };
/** All conditions that are filled in must fit. The people get the leads in turn. */
export type CrmStageKind = 'OPEN' | 'WON' | 'LOST';
/** What a deal must have before it may enter the stage. */
export type CrmStageNeed = 'value' | 'expectedOn' | 'products' | 'quotation' | 'approval';
export type CrmStage = { key: string; name: string; kind: CrmStageKind; chance: number; active: boolean; needs: Record<CrmStageNeed, boolean> };
/** A way of selling: its stages in order. A deal stays in its pipeline. */
export type CrmPipeline = { key: string; name: string; active: boolean; stages: CrmStage[] };
/** A deal that needs a yes: by its worth or its discount, before the stages named as "pipeline:stage", or before it is won. */
export type CrmDealRule = { by: 'amount' | 'discount'; from: number; stages: string[]; approverIds: string[] };
export type CrmLostReason = { key: string; name: string; active: boolean };
export type CrmRule = { shopIds: string[]; /** A rule from before it could ask for the source has none. */ sources?: string[]; cities: string[]; productGroups: string[]; userIds: string[] };
export type CrmConversion = { keepSalesPerson: boolean; askGstin: boolean; startQuotation: boolean; customerGroupId: string | null };
export type OwnerMay = 'statuses' | 'sources' | 'fields' | 'assignment' | 'questions' | 'scoring' | 'dashboardBoxes' | 'automations' | 'customerMoney' | 'cleanup' | 'loyalty' | 'visits' | 'service' | 'moreFields' | 'checks' | 'pipelines' | 'lostReasons' | 'dealRules';
/** Hours the company is at work until a ticket has to be solved. */
export type CrmPriority = 'URGENT' | 'HIGH' | 'NORMAL' | 'LOW';
/** What happens by itself (apps/api .../automations/automation.schema.ts). */
export type CrmTriggerType = 'lead_created' | 'lead_assigned' | 'status_changed' | 'message_received' | 'form_sent' | 'no_answer' | 'follow_up_late' | 'date_reached' | 'deal_stage' | 'quotation_sent' | 'quotation_accepted' | 'quotation_expired' | 'order_created' | 'by_hand';
export type CrmConditionField = 'source' | 'status' | 'temperature' | 'city' | 'product_group' | 'budget' | 'owner' | 'label' | 'replied';
export type CrmCondition = { field: CrmConditionField; is: 'equals' | 'not' | 'at_least' | 'empty' | 'filled'; value: string };
export type CrmActionStep =
  | { kind: 'do'; action: 'assign'; to: string }
  | { kind: 'do'; action: 'status'; statusKey: string }
  | { kind: 'do'; action: 'task'; title: string; inMinutes: number }
  | { kind: 'do'; action: 'notify'; who: string; text: string }
  | { kind: 'do'; action: 'label'; label: string }
  | { kind: 'do'; action: 'points'; points: number }
  | { kind: 'do'; action: 'approval'; approverId: string; text: string }
  | { kind: 'do'; action: 'message'; templateId: string }
  | { kind: 'do'; action: 'email'; templateId: string; purpose: 'PROMOTION' | 'SERVICE' }
  | { kind: 'do'; action: 'webhook'; connection: string; path: string };
export type CrmStep =
  | { kind: 'wait'; minutes: number; workingHours: boolean }
  | { kind: 'wait_reply'; minutes: number; workingHours: boolean; stopIfAnswered?: boolean }
  | { kind: 'if'; all: CrmCondition[]; then: CrmStep[]; otherwise: CrmStep[] }
  | { kind: 'stop' }
  | CrmActionStep;
/** `activeSince` is set by publishing: nothing older starts it. */
export type CrmAutomation = { key: string; name: string; active: boolean; trigger: { type: CrmTriggerType; to: string }; when: CrmCondition[]; steps: CrmStep[]; activeSince: string | null };
/** `days`: 0 is Sunday. */
export type CrmWorkingHours = { days: number[]; from: string; to: string; holidays: string[] };
export type AutomationSample = { source: string; status: string; temperature: string; city: string; product_group: string; budget: number | null; owner: string; label: string[]; replied: boolean };
export type AutomationPreview = { starts: boolean; because: string[]; steps: string[] };
export type CrmReportKey = 'month' | 'funnel' | 'money' | 'won_lost' | 'lost_reasons' | 'expected' | 'sources' | 'conversion' | 'salesperson' | 'first_answer' | 'lead_age' | 'followups' | 'tickets' | 'ticket_kinds' | 'forecast' | 'revenue_source';
/** What the AI can see in an enquiry, and what each is worth (apps/api .../setup/crm-setup.schema.ts). */
export type AiSignal = 'saidNeed' | 'saidBudget' | 'saidWhen' | 'soon' | 'business' | 'askedPrice' | 'onlyLooking';
export type CrmScoring = { points: Record<AiSignal, number>; hotFrom: number; warmFrom: number };
/** What only SoftDigit sets about the AI. */
export type CrmAi = { about: string; marks: { company: boolean; mistake: boolean; junk: boolean }; monthlyRuns: number; askLimit: number; quietHours: number; firstTemplate: string | null };

/** One customer's CRM setup. The API refuses any property it does not know, so nothing of the page may be kept in it. */
export type CrmSetup = {
  pack: string;
  packVersion: number;
  statuses: CrmStatus[];
  sources: CrmSource[];
  questions: CrmQuestion[];
  fields: CrmField[];
  moreFields: Record<CrmMoreOf, CrmMoreField[]>;
  checks: CrmCheck[];
  /** `budget`, a question or a field, and the roles that neither see nor change it. */
  hidden: { key: string; roles: HiddenRole[] }[];
  layouts: { role: LayoutRole; cards: PageCard[] }[];
  assignment: CrmRule[];
  conversion: CrmConversion;
  shopSeesAll: boolean;
  customerMoney: boolean;
  cleanup: { closedLeadMonths: number | null };
  /** Points for purchases: for each full 100 of an invoice, from a day on. */
  loyalty: { pointsPer100: number; expiryMonths: number | null; referralPoints: number; startsOn: string | null };
  visits: { keepPlaceDays: number };
  service: { hours: Record<CrmPriority, number> };
  /** People who may get an offer by email in 24 hours. */
  emailOffers: { aDay: number };
  ownerMay: OwnerMay[];
  features: Record<CrmFeature, boolean>;
  whatsapp: { shopId: string | null; askBranch: boolean; campaignRate: number | null; campaignsADay: number };
  scoring: CrmScoring;
  ai: CrmAi;
  pipelines: CrmPipeline[];
  lostReasons: CrmLostReason[];
  /** Who says yes to a move into a stage that needs approval. */
  dealApproverId: string | null;
  dealRules: CrmDealRule[];
  staffReports: CrmReportKey[];
  dashboardBoxes: CrmReportKey[];
  automations: CrmAutomation[];
  workingHours: CrmWorkingHours;
};

/** What of the CRM can be switched off for a company. */
export type CrmFeature = 'aiScore' | 'aiChat' | 'import' | 'export' | 'dashboard' | 'quotations' | 'comments' | 'assistant' | 'inbox' | 'email' | 'forms' | 'hooks' | 'googleLeads' | 'metaLeads' | 'marketplaces' | 'deals' | 'automations' | 'reportBuilder' | 'campaigns' | 'care' | 'insights' | 'meetings' | 'booking' | 'loyalty' | 'visits' | 'serviceDesk' | 'articles' | 'leadCampaigns' | 'emailCampaigns' | 'automationEmails' | 'series' | 'siteChat';

export type SetupChange = { question: string; live: string; draft: string };
/** `basedOn` is the live version the draft was last checked against. */
export type SetupDraft = { document: CrmSetup; revision: number; basedOn: number; changes: SetupChange[] };
export type SetupVersion = { version: number; publishedAt: string; reason: string | null };
export type CrmPerson = { id: string; name: string };
export type CrmShop = { id: string; name: string; people: CrmPerson[] };

/** What every write answers with. Version 0 is the starter pack. */
export type SetupState = {
  live: { version: number; document: CrmSetup; publishedAt: string | null };
  draft: SetupDraft | null;
  versions: SetupVersion[];
};
export type CustomerGroup = { id: string; name: string };
/** What the AI did for one shop this month. */
export type AiUse = { shop: string; checks: number; costMicros: number };
/** A filled-in setup for a kind of business. */
export type CrmPack = { key: string; name: string; version: number };
/** `customerGroups`: the ones a new customer can be put into. `templates`: the messages the AI may write first. */
export type SetupOverview = SetupState & { shops: CrmShop[]; customerGroups: CustomerGroup[]; templates: { id: string; title: string }[]; connections: string[]; emailTemplates: { id: string; name: string }[]; aiUse: AiUse[]; packs: CrmPack[] };

export type SampleLead = { shopId?: string; source?: string; city?: string; productGroup?: string; need?: string; budget?: string; neededBy?: string; answers?: Record<string, string> };
export type SampleResult = { goesTo: string[] | null; rule: number | null; qualified: boolean; missing: string[] };

const path = (companyId: string) => `/platform/tenants/${encodeURIComponent(companyId)}/crm-setup`;

export const crmSetupApi = {
  async get(companyId: string): Promise<SetupOverview> {
    const res = await api.get(path(companyId));
    return unwrap<SetupOverview>(res.data);
  },
  /** What the page read: the draft's `revision`, 0 without one, and the live version. 409 SETUP_CHANGED when either moved on. */
  async saveDraft(companyId: string, { revision, basedOn }: { revision: number; basedOn: number }, document: CrmSetup): Promise<SetupState> {
    const res = await api.put(`${path(companyId)}/draft`, { revision, basedOn, document });
    return unwrap<SetupState>(res.data);
  },
  async discardDraft(companyId: string, revision: number): Promise<SetupState> {
    const res = await api.delete(`${path(companyId)}/draft`, { params: { revision } });
    return unwrap<SetupState>(res.data);
  },
  async publish(companyId: string, revision: number, reason: string): Promise<SetupState> {
    const res = await api.post(`${path(companyId)}/publish`, { revision, reason });
    return unwrap<SetupState>(res.data);
  },
  async goBack(companyId: string, version: number, reason: string): Promise<SetupState> {
    const res = await api.post(`${path(companyId)}/go-back`, { version, reason });
    return unwrap<SetupState>(res.data);
  },
  /** An automation drawn from a description, switched off; or why none was drawn. Saves nothing. */
  async draftAutomation(companyId: string, document: CrmSetup, words: string): Promise<{ automation: CrmAutomation | null; reason: string | null }> {
    const res = await api.post(`${path(companyId)}/draft-automation`, { document, words });
    return unwrap<{ automation: CrmAutomation | null; reason: string | null }>(res.data);
  },
  /** What one automation would do for a made-up lead. Writes and sends nothing. */
  async tryAutomation(companyId: string, document: CrmSetup, automationKey: string, sample: AutomationSample): Promise<AutomationPreview> {
    const res = await api.post(`${path(companyId)}/try-automation`, { document, automationKey, sample });
    return unwrap<AutomationPreview>(res.data);
  },
  /** A pack laid on a setup: what the shop changed stays, and is named in `kept`. Saves nothing. */
  async applyPack(companyId: string, document: CrmSetup, pack: string): Promise<{ document: CrmSetup; kept: string[] }> {
    const res = await api.post(`${path(companyId)}/apply-pack`, { document, pack });
    return unwrap<{ document: CrmSetup; kept: string[] }>(res.data);
  },
  /** Where made-up leads would go. Saves nothing. */
  async try(companyId: string, document: CrmSetup, samples: SampleLead[]): Promise<SampleResult[]> {
    const res = await api.post(`${path(companyId)}/try`, { document, samples });
    return unwrap<SampleResult[]>(res.data);
  },
};
