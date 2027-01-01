import type { Meeting } from './meetings/hooks';

/** What the CRM API answers (apps/api/src/modules/crm). Moments are ISO texts; a day is `YYYY-MM-DD`. */

export type StatusKind = 'NEW' | 'WORKING' | 'QUALIFIED' | 'CONVERTED' | 'CLOSED';
export type Named = { id: string; name: string };
export type Answer = string | number | boolean | null;

export type Lead = {
  id: string;
  contactId: string;
  name: string;
  phone: string | null;
  email: string | null;
  city: string | null;
  organisation: string | null;
  gstin: string | null;
  gstinWrong?: boolean;
  labels?: string[];
  customerId: string | null;
  need: string;
  productGroup: string | null;
  quantity: string | null;
  budget: string | null;
  neededBy: string | null;
  answers: Record<string, unknown>;
  statusKey: string;
  statusKind: StatusKind;
  statusAt: string;
  closedReason: string | null;
  sourceKey: string;
  latestSourceKey: string;
  owner: Named | null;
  shop: Named | null;
  enquiryAt: string;
  nextFollowUpAt: string | null;
  convertedAt: string | null;
  createdAt: string;
  /** What the AI made of it. None means not judged, which is not Cold. */
  temperature?: Temperature | null;
  points?: number | null;
  /** Of the points, what automations added or took off. */
  addedPoints?: number;
  marks?: LeadMark[];
  verify?: VerifyState | null;
};

export type Temperature = 'HOT' | 'WARM' | 'COLD';
export type LeadMark = 'COMPANY' | 'MISTAKE' | 'JUNK';
/** A doubtful lead waits for a call (PENDING), or the call said this. */
export type VerifyState = 'PENDING' | 'INTERESTED' | 'MISTAKE' | 'NO_ANSWER' | 'TRY_AGAIN';
export type VerifyResult = Exclude<VerifyState, 'PENDING'>;
export type Judgement = { reason: string; nextStep?: string | null; facts: { need: string | null; budget: string | null; when: string | null }; signals: Record<string, boolean>; model: string; createdAt: string };
export type AiSignal = 'saidNeed' | 'saidBudget' | 'saidWhen' | 'soon' | 'business' | 'askedPrice' | 'onlyLooking';
export type Scoring = { points: Record<AiSignal, number>; hotFrom: number; warmFrom: number };

export type Channel = 'PHONE' | 'WHATSAPP' | 'EMAIL' | 'SMS' | 'AI_PHONE';
export type Purpose = 'ENQUIRY' | 'PROMOTION' | (string & {});
export type Agreed = { channel: Channel; purpose: Purpose };
export type Permission = Agreed & { state: 'YES' | 'NO' | 'UNKNOWN' | 'ENDED'; reason: string; at: string | null };

export type CallOutcome = 'INTERESTED' | 'WANTS_PRICE' | 'CALL_BACK' | 'NO_ANSWER' | 'NOT_INTERESTED' | 'WRONG_NUMBER';
export type LeadEvent = {
  kind: 'EVENT';
  id: string;
  type: string;
  at: string;
  by: string | null;
  fromStatusKey: string | null;
  toStatusKey: string | null;
  rule: string | null;
  undone: boolean;
  data: Record<string, unknown> | null;
  /** A change the program made that can still be taken back. */
  canUndo?: boolean;
};
export type Activity = {
  kind: 'ACTIVITY';
  id: string;
  type: 'CALL' | 'NOTE' | 'FOLLOW_UP' | (string & {});
  at: string;
  by: string | null;
  outcome: string | null;
  body: string | null;
  dueAt: string | null;
  doneAt: string | null;
  /** A follow-up an automation planned, still to be done. */
  canUndo?: boolean;
};
export type TimelineEntry = LeadEvent | Activity;

export type LeadDetail = Lead & {
  /** Names behind the answers that are ids, by field key. */
  refs?: Record<string, { name: string; commentId?: string }>;
  judgement?: Judgement | null;
  questions: { key: string; label: string; needed: boolean; answered: boolean }[];
  permissions: Permission[];
  knownElsewhere: boolean;
  otherLeads: { id: string; need: string; statusKey: string; createdAt: string }[];
  /** This person gives leads of the shop to others. */
  manages: boolean;
  undo: { statusKey: string | null; rule: string } | null;
  /** When the lead came to each status. */
  steps: Record<string, string>;
  timeline: TimelineEntry[];
};
/** The lead was saved, and is no longer this person's to see. */
export type GivenAway = { id: string; givenAway: true };

export type Page<T> = { items: T[]; total: number; page: number; limit: number };
export type BoardColumn = { key: string; name: string; kind: StatusKind; active: boolean; total: number; items: Lead[] };
export type Summary = { open: number; today: number; overdue: number; qualified: number; newThisWeek: number };
export type CheckAnswer = { valid: boolean; leads: Lead[]; colleague: boolean; knownElsewhere: boolean };

export type FollowUp = { id: string; dueAt: string; body: string | null };
export type MyDay = { overdue: (Lead & { followUp: FollowUp | null })[]; today: (Lead & { followUp: FollowUp | null })[]; fresh: Lead[]; tasks: { overdue: Task[]; today: Task[] }; /** Null while they are switched off. */ meetings?: { today: Meeting[]; open: Meeting[] } | null; birthdays?: { id: string; name: string; phone: string | null }[] | null; /** Counted only while somebody set a goal for the day. */ calls?: { made: number; goal: number | null } };

export type TaskRepeat = 'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY';
export type Task = {
  id: string; title: string; note: string | null; dueAt: string; repeat: TaskRepeat; doneAt: string | null; createdAt: string;
  assignee: Named | null; createdBy: Named | null; shop: Named;
  /** What it hangs on, when this person may open that. */
  about: { kind: 'lead' | 'deal' | 'person' | 'company'; id: string; name: string } | null;
  mayDelete: boolean;
};
/** The one record a task hangs on. */
export type TaskOf = { leadId: string } | { dealId: string } | { contactId: string } | { organisationId: string };
export type TaskQuery = { of: 'mine' | 'given' | 'all'; done?: boolean; limit?: number; leadId?: string; dealId?: string; contactId?: string; organisationId?: string };
export type NewTask = { title: string; note?: string; dueAt: string; repeat: TaskRepeat; assigneeId: string } & (TaskOf | { shopId: string });
export type TaskChanges = { title?: string; note?: string | null; dueAt?: string; repeat?: TaskRepeat; assigneeId?: string; done?: boolean };

export type PersonRow = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  city: string | null;
  organisation: string | null;
  customerId: string | null;
  shop: Named | null;
  leads: { id: string; need: string; statusKey: string; createdAt: string }[];
};
export type OrganisationRow = { id: string; name: string; gstin: string | null; city: string | null; shop: Named | null; people: Named[]; leads: number };

/** Of one part its newest rows, and how many there are. */
export type Part<T> = { total: number; items: T[] };
type Document = { id: string; number: string; status: string; total: string | null; createdAt: string };
/** Everything the shop has with a person or a company. A part is null when this person may not open it, or it is switched off. */
export type CustomerParts = {
  leads: { open: number } & Part<{ id: string; need: string; statusKey: string; statusKind: StatusKind; createdAt: string; nextFollowUpAt: string | null; person: string; owner: string | null }>;
  deals: ({ open: number; worth: string | null } & Part<{ id: string; title: string; pipelineKey: string; stageKey: string; stageKind: StageKind; value: string | null; createdAt: string; owner: string | null }>) | null;
  chats: Part<{ id: string; state: string; channel: 'WHATSAPP' | 'EMAIL' | 'WEBSITE'; lastMessageAt: string; handedOver: boolean; owner: string | null }> | null;
  quotations: Part<Document> | null;
  orders: Part<Document> | null;
  complaints: ({ open: number } & Part<{ id: string; text: string; state: string; createdAt: string }>) | null;
  care: Part<{ id: string; kind: CareKindKey; about: string; aboutDate: string | null }> | null;
  /** From Accounting. `balance` is what they owe; null when there were too many customers to add up. */
  money: { balance: string | null; customerId: string | null; entries: { id: string; date: string; type: string; reference: string; amount: string }[] } | null;
};
export type CareKindKey = 'WARRANTY' | 'RENEWAL' | 'SERVICE' | 'REPEAT' | 'FEEDBACK' | 'BIRTHDAY';
export type PersonDetail = {
  id: string; name: string; phone: string | null; email: string | null; city: string | null; answers?: Record<string, unknown>; createdAt: string; organisation: (Named & { mayOpen: boolean }) | null;
  customer: { id: string; code: string; name: string } | null; isCustomer: boolean; customerId?: string | null; /** MM-DD, or YYYY-MM-DD when the year is known. */ birthday?: string | null; shop: Named | null; owner: Named | null; permissions: Permission[]; knownElsewhere: boolean; manages: boolean; parts: CustomerParts;
};
export type OrganisationDetail = {
  id: string; name: string; gstin: string | null; gstinWrong: boolean; city: string | null; answers?: Record<string, unknown>; createdAt: string; shop: Named | null; parent: Named | null; branches: (Named & { city: string | null })[];
  people: { id: string; name: string; phone: string | null; email: string | null; isCustomer: boolean }[]; manages: boolean; parts: CustomerParts;
};
export type PersonInput = { name?: string; phone?: string | null; email?: string | null; city?: string | null; organisation?: string | null; organisationId?: string; birthday?: string | null; answers?: Record<string, Answer> };
export type OrganisationInput = { name?: string; gstin?: string | null; city?: string | null; parentId?: string | null; answers?: Record<string, Answer> };
export type DuplicatesOf = 'people' | 'organisations';
export type DuplicateRow = { id: string; name: string; city: string | null; shop: Named | null; phone?: string | null; email?: string | null; organisation?: string | null; isCustomer?: boolean; leads?: number; gstin?: string | null; people?: number };
export type Duplicate = { why: 'NUMBER' | 'GSTIN' | 'NAME'; a: DuplicateRow; b: DuplicateRow };

export type Dashboard = Summary & {
  statuses: { key: string; name: string; kind: StatusKind; leads: number }[];
};

export type SetupStatus = { key: string; name: string; kind: StatusKind; active: boolean };
export type SetupSource = { key: string; name: string; active: boolean };
export type SetupQuestion = { key: string; label: string; needed: boolean; ask?: string };
export type FieldType = 'text' | 'number' | 'date' | 'yes_no' | 'choice' | 'money' | 'phone' | 'email' | 'link' | 'calculated' | 'person' | 'product' | 'file';
export type SetupField = { key: string; label: string; type: FieldType; choices: string[]; formula?: string; active: boolean };
export type SetupRule = { shopIds: string[]; /** A rule from before it could ask for the source has none. */ sources?: string[]; cities: string[]; productGroups: string[]; userIds: string[] };
export type SetupPart = 'statuses' | 'sources' | 'fields' | 'assignment' | 'questions' | 'scoring' | 'dashboardBoxes' | 'automations' | 'customerMoney' | 'cleanup' | 'loyalty' | 'visits' | 'service' | 'moreFields' | 'checks' | 'pipelines' | 'lostReasons' | 'dealRules';
/** Points for purchases: for each full 100 of an invoice without tax, from a day on. */
export type LoyaltyRule = { pointsPer100: number; expiryMonths: number | null; referralPoints: number; startsOn: string | null };
export type Priority = 'URGENT' | 'HIGH' | 'NORMAL' | 'LOW';
export type MoreOf = 'deal' | 'person' | 'company';
export type CheckOf = 'lead' | MoreOf;
/** A rule for what may be saved. `value` is the limit; none for what only has to be filled in. */
export type SetupCheck = { key: string; of: CheckOf; field: string; is: 'filled' | 'at_most' | 'at_least'; value: number | null; message: string; active: boolean };
/** What happens by itself (apps/api .../automations/automation.schema.ts). */
export type TriggerType = 'lead_created' | 'lead_assigned' | 'status_changed' | 'message_received' | 'form_sent' | 'no_answer' | 'follow_up_late' | 'date_reached' | 'deal_stage' | 'quotation_sent' | 'quotation_accepted' | 'quotation_expired' | 'order_created' | 'by_hand';
export type ConditionField = 'source' | 'status' | 'temperature' | 'city' | 'product_group' | 'budget' | 'owner' | 'label' | 'replied';
export type Condition = { field: ConditionField; is: 'equals' | 'not' | 'at_least' | 'empty' | 'filled'; value: string };
export type ActionStep =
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
export type AutomationStep =
  | { kind: 'wait'; minutes: number; workingHours: boolean }
  | { kind: 'wait_reply'; minutes: number; workingHours: boolean; stopIfAnswered?: boolean }
  | { kind: 'if'; all: Condition[]; then: AutomationStep[]; otherwise: AutomationStep[] }
  | { kind: 'stop' }
  | ActionStep;
export type Automation = { key: string; name: string; active: boolean; trigger: { type: TriggerType; to: string }; when: Condition[]; steps: AutomationStep[]; activeSince: string | null };
export type AutomationChoices = { people: Named[]; templates: { id: string; title: string }[]; connections: string[]; emailTemplates?: { id: string; name: string }[] };
export type AutomationPreview = { starts: boolean; because: string[]; steps: string[] };
export type RunState = 'RUNNING' | 'WAITING' | 'APPROVAL' | 'DONE' | 'STOPPED' | 'FAILED';
export type AutomationRun = {
  id: string; automationKey: string; name: string; state: RunState; reason: string | null; leadId: string; leadName: string; createdAt: string; resumeAt: string | null; waitingFor: string | null;
  steps: { what: string; state: string; note: string | null; error: string | null; at: string }[];
};
export type SetupDocument = {
  pack: string;
  packVersion: number;
  statuses: SetupStatus[];
  sources: SetupSource[];
  questions: SetupQuestion[];
  fields: SetupField[];
  assignment: SetupRule[];
  conversion: { keepSalesPerson: boolean; askGstin: boolean; startQuotation: boolean; customerGroupId: string | null };
  shopSeesAll: boolean;
  customerMoney: boolean;
  cleanup: { closedLeadMonths: number | null };
  loyalty: LoyaltyRule;
  /** How long the place of a check-in is kept. */
  visits: { keepPlaceDays: number };
  /** Hours the company is at work until a ticket has to be solved. */
  service: { hours: Record<Priority, number> };
  /** The shop's own fields of a deal, a person and a company. */
  moreFields: Record<MoreOf, SetupField[]>;
  checks: SetupCheck[];
  ownerMay: SetupPart[];
  /** What of the CRM is on for this company. */
  features: Record<CrmFeature, boolean>;
  whatsapp: { shopId: string | null; askBranch: boolean; campaignRate: number | null; campaignsADay: number };
  scoring: Scoring;
  pipelines: SetupPipeline[];
  lostReasons: SetupLostReason[];
  /** Who approves a move that asks for it. */
  dealApproverId: string | null;
  /** Deals that need a yes by what they are worth, or by how far they are below the normal prices. */
  dealRules: DealRule[];
  /** The reports people who do not see the whole company may open. */
  staffReports: ReportKey[];
  /** The reports shown as boxes on the dashboard, in this order. */
  dashboardBoxes: ReportKey[];
  automations: Automation[];
};
export type CrmFeature = 'aiScore' | 'aiChat' | 'import' | 'export' | 'dashboard' | 'quotations' | 'comments' | 'assistant' | 'inbox' | 'email' | 'forms' | 'hooks' | 'googleLeads' | 'metaLeads' | 'marketplaces' | 'deals' | 'automations' | 'reportBuilder' | 'campaigns' | 'care' | 'insights' | 'meetings' | 'booking' | 'loyalty' | 'visits' | 'serviceDesk' | 'articles' | 'leadCampaigns' | 'emailCampaigns' | 'automationEmails' | 'series' | 'siteChat';

export type StageKind = 'OPEN' | 'WON' | 'LOST';
/** What a deal must have before it may enter the stage. */
export type StageNeeds = { value: boolean; expectedOn: boolean; products: boolean; quotation: boolean; approval: boolean };
export type SetupStage = { key: string; name: string; kind: StageKind; chance: number; active: boolean; needs: StageNeeds };
export type SetupPipeline = { key: string; name: string; active: boolean; stages: SetupStage[] };
/** `stages`: as "pipeline:stage"; none is before a deal is won. The approvers are asked one after the other. */
export type DealRule = { by: 'amount' | 'discount'; from: number; stages: string[]; approverIds: string[] };
export type SetupLostReason = { key: string; name: string; active: boolean };

export type Deal = {
  id: string; title: string; pipelineKey: string; stageKey: string; stageKind: StageKind; value: string | null; expectedOn: string | null;
  lostReason: string | null; lostNote: string | null; stageAt: string; closedAt: string | null; createdAt: string; leadId: string | null; nextFollowUpAt: string | null;
  owner: Named | null; shop: Named; contact: { id: string; name: string; phone: string | null; organisation: string | null };
};
export type DealItem = { id: string; productId: string | null; name: string; quantity: string; price: string | null; listPrice?: string | null; stock?: string | null };
export type DealEvent = {
  id: string; type: 'CREATED' | 'STAGE' | 'CHANGED' | 'QUOTATION' | 'APPROVAL' | 'DELETED' | 'RESTORED' | 'MEETING' | 'DEALS_MERGED' | 'MERGED'; stageName: string; stageKind: StageKind; fromStageKey: string | null; chance: number;
  data: { from?: string; back?: boolean; then?: string; fields?: string; owner?: string | null; state?: string; number?: string; total?: string; automatic?: boolean; order?: string; missing?: string; approved?: boolean; to?: string; approver?: string; reason?: string; why?: string; changes?: FieldChange[]; ownerFrom?: string | null; person?: string; role?: DealRole | null; what?: string; title?: string; at?: string; outcome?: string };
  actor: string | null; createdAt: string;
};
/** One action on many records: each is done by the rules of one, and a refused one says why. */
export type ManyLeads = { ids: string[]; action: 'give' | 'status' | 'label' | 'unlabel' | 'delete' | 'restore'; ownerId?: string | null; statusKey?: string; reason?: string; label?: string; withDeals?: boolean };
export type ManyDeals = { ids: string[]; action: 'give' | 'delete' | 'restore'; ownerId?: string | null };
export type BatchResult = { done: number; skipped: { id: string; name: string | null; reason: string }[] };
export type BinOf = 'leads' | 'deals';
export type BinRow = { id: string; name: string; text: string; shop: Named | null; deletedAt: string; deletedBy: string | null; goneOn: string };
export type DealQuotation = { id: string; number: string; status: string; total: string | null; validUntil: string | null; refused: boolean; expired: boolean; order: { id: string; number: string; status: string } | null };
export type DealRole = 'DECIDES' | 'PAYS' | 'USES' | 'OTHER';
export type DealPerson = { id: string; name: string; phone: string | null; role: DealRole | null; main: boolean };
/** A field and its values before and after, as the history tells them. */
export type FieldChange = { field: string; from: string | number | boolean | null; to: string | number | boolean | null };
/** From 1 to 99, with the reasons for and against. Only of an open deal. */
export type DealScore = { score: number; reasons: { good: boolean; text: string }[] };
export type DealDetail = Deal & { answers?: Record<string, unknown>; score?: DealScore | null; people: DealPerson[]; items: DealItem[]; events: DealEvent[]; quotations: DealQuotation[]; approval: { stageKey: string; approver: string | null; mine: boolean; /** Who is asked after that. */ then?: string[] } | null };
export type DealColumn = { key: string; name: string; kind: StageKind; chance: number; active: boolean; count: number; value: string | null; deals: Deal[] };
export type DealBoard = { pipeline: { key: string; name: string }; stages: DealColumn[] };
export type DealFilters = { q?: string; ownerId?: string; shopId?: string; pipeline?: string; stage?: string; closed?: boolean };
/** What a deal is made with or changed to; only what is named changes. */
export type DealInput = { pipelineKey?: string; title?: string; expectedOn?: string | null; value?: number | null; answers?: Record<string, Answer>; items?: { productId: string; quantity: number; price: number | null }[] };
export type DealMove = { id: string; stageKey: string; lostReason?: string; lostNote?: string };

export type FormContent = {
  language: string;
  title: string;
  intro: string;
  button: string;
  thanks: string;
  labels: { name: string; phone: string; email: string; city: string; message: string; files: string };
  askEmail: boolean;
  askCity: boolean;
  askMessage: boolean;
  askFiles: boolean;
  questions: { label: string; choices: string[]; required: boolean; showIf?: { question: number; is: string } }[];
  ticks: { channel: 'WHATSAPP' | 'PHONE' | 'EMAIL' | 'SMS'; purpose: 'PROMOTION' | 'SERVICE'; text: string }[];
};
export type LeadForm = {
  id: string; name: string; shopId: string; sourceKey: string; campaign: string | null; active: boolean; content: FormContent;
  path: string; hookSet: boolean; googleSet: boolean; whatsappLink: string | null; received: number; waiting: number; failed: number; tests: number;
};
export type LeadForms = {
  base: string | null; protection: boolean; files: boolean;
  doors: { forms: boolean; hooks: boolean; googleLeads: boolean };
  sources: { key: string; name: string }[];
  forms: LeadForm[];
};
export type MetaPage = {
  id: string; pageId: string; name: string; formId: string | null; lastError: string | null; received: number; waiting: number; failed: number; tests: number;
};
export type MetaPages = {
  /** What Meta's sign-in needs; none when the server is not set up for lead ads. */
  login: { appId: string; configId: string } | null;
  forms: { id: string; name: string }[];
  pages: MetaPage[];
};
export type Marketplace = { key: string; name: string; /** It sends each enquiry to an address of ours. */ sends: boolean; /** What we fetch with; none when it only sends. */ keys: { name: string; label: string }[] };
export type MarketplaceConnection = {
  id: string; marketplace: string; shopId: string; active: boolean; addressSet: boolean; keysSet: boolean; stopped: boolean; problem: string | null;
  lastLead: { at: string; product: string | null } | null; answeredAt: string | null; received: number; waiting: number; failed: number;
};
export type Marketplaces = { base: string | null; marketplaces: Marketplace[]; connections: MarketplaceConnection[] };
export type Submission = {
  id: string; at: string; via: 'FORM' | 'HOOK' | 'GOOGLE' | 'META' | 'MARKETPLACE'; form: string; name: string; phone: string | null; email: string | null; city: string | null;
  message: string | null; answers: { question: string; answer: string }[]; agreed: string[]; campaign: string | null; files: { id: string; name: string; size: number }[]; filesLost: number;
};
export type Setup = { version: number; document: SetupDocument; publishedAt: string | null; mayChange: SetupPart[]; hiddenFields?: string[]; pageCards?: string[] | null };
/** What was published before. `by` is not told for somebody outside the company. */
export type SetupVersion = { version: number; publishedAt: string | null; reason: string | null; by: string | null };
export type SetupChanges = Partial<Pick<SetupDocument, SetupPart>>;

export type CustomerMatch = { id: string; customerCode: string; customerName: string; phone: string | null; email: string | null; taxId: string | null; isActive: boolean };
export type LeadQuotation = { id: string; quoteNumber: string; status: string; totalValue: string | null; quoteDate: string; validUntil: string | null };

export type QuickView = 'mine' | 'unassigned' | 'today' | 'overdue';
export type LeadFilters = { quick?: QuickView; q?: string; status?: string; source?: string; ownerId?: string; shopId?: string; closed?: boolean; temperature?: Temperature; verify?: boolean; by?: string; min?: string; max?: string; sort?: string; order?: 'asc' | 'desc' };

export type NewLead = {
  /** A person who is known already. */
  contactId?: string;
  name: string;
  phone?: string;
  email?: string;
  organisation?: string;
  gstin?: string;
  city?: string;
  need?: string;
  productGroup?: string;
  budget?: number;
  neededBy?: string;
  answers?: Record<string, Answer>;
  sourceKey: string;
  shopId: string | null;
  owner: string;
  agreed: Agreed[];
  followUpAt?: string;
};
export type LeadChanges = Partial<Record<'name' | 'phone' | 'email' | 'organisation' | 'gstin' | 'city' | 'need' | 'productGroup' | 'quantity' | 'neededBy', string | null>> & {
  budget?: number | null;
  answers?: Record<string, Answer>;
};

/** What the rows of a list are. */
export type ImportKind = 'leads' | 'people' | 'companies' | 'deals';
export type ImportTarget = 'name' | 'phone' | 'email' | 'organisation' | 'gstin' | 'city' | 'need' | 'productGroup' | 'quantity' | 'budget';
/** Also `field:<key>` for a field of the shop's own, and the places of a deal. */
export type ColumnMap = (string | null)[];
export type ReadFile = { fileName: string; rows: number; headers: string[]; columns: ColumnMap; firstRow: string[]; targets?: { key: string; label: string }[] };
export type ImportRow = Record<Exclude<ImportTarget, 'name' | 'need'>, string | null> & { row: number; name: string; need: string; problem: string | null; known: boolean };
export type ImportCheck = { rows: number; fresh: number; known: number; errors: number; sample: ImportRow[]; problems: ImportRow[]; changing?: number; updates?: { id: string; row: number; name: string; changes: FieldChange[] }[]; leftOut?: number; leftOutSample?: { row: number; name: string; reason: string }[] };
export type ImportBatch = { id: string; fileName: string; shopId: string; rows: number; added: number; known: number; skipped: number; createdAt: string; takenBackAt: string | null; mayTakeBack?: boolean; what?: ImportKind; updated?: number; hasOldValues?: boolean };
export type ImportResult = ImportBatch & { owners: (Named & { leads: number })[] };
export type ImportChoices = { shopId: string; sourceKey: string; owner: string; agreed: 'enquiry' | 'promotion' | 'unknown'; proof: string; known: 'add' | 'skip' | 'update' };

/** How many of each kind deleting a person removes. */
export type Erased = Record<'leads' | 'openDeals' | 'closedDeals' | 'chats' | 'messages' | 'emails' | 'comments' | 'files' | 'tasks' | 'meetings' | 'visits' | 'forms' | 'campaigns' | 'afterSale', number>;
export type Erasure = { id: string; askedBy: 'PERSON' | 'FOR_THEM' | 'AUTHORITY' | 'COMPANY'; at: string; by: string | null; removed: Erased };

/** Whom a mail is for. */
export type MailAbout = { leadId: string } | { contactId: string };
export type EmailTemplate = { id: string; name: string; subject: string; body: string };

// ── the inbox ───────────────────────────────────────────────────────────────

/** What staff look up while they answer. */
export type Article = { id: string; title: string; body: string; labels: string[]; updatedAt: string };
/** A chat box for the shop's own website. */
export type SiteChat = { id: string; name: string; shopId: string; active: boolean; colour: string; greeting: string; consent: string; origins: string[]; path: string; chats: number };
export type SiteChats = { base: string | null; protection: boolean; boxes: SiteChat[] };

export type ChatState = 'OPEN' | 'PENDING' | 'RESOLVED';
export type ChatFilters = { view: 'all' | 'mine' | 'unassigned'; state: ChatState; q: string };
export type ChatRow = {
  id: string;
  name: string;
  phone: string;
  channel: 'WHATSAPP' | 'EMAIL' | 'WEBSITE';
  state: ChatState;
  labels: string[];
  owner: Named | null;
  shop: Named | null;
  waitingSince: string | null;
  lastMessageAt: string;
  handedOver: boolean;
  lead: { id: string; statusKey: string; statusKind: StatusKind; need: string; sourceKey: string; nextFollowUpAt: string | null } | null;
  isCustomer: boolean;
  last: { direction: 'IN' | 'OUT' | 'NOTE'; kind: string; body: string } | null;
};
export type ChatMessage = {
  id: string;
  direction: 'IN' | 'OUT' | 'NOTE';
  kind: string;
  body: string;
  status: 'RECEIVED' | 'SENDING' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | 'UNKNOWN';
  error: string | null;
  at: string;
  by: string | null;
  byAi?: boolean;
  file: { name: string | null; type: string | null; size: number | null } | null;
};
export type Chat = ChatRow & {
  messages: ChatMessage[];
  permissions: Permission[];
  windowEndsAt: string | null;
  blocked: 'HANDED_OVER' | 'STOPPED' | 'WINDOW_OVER' | null;
  /** Whether the AI answers this chat, and what it passed on. */
  ai?: { state: 'ON' | 'OFF' | 'HANDED'; note: string | null } | null;
  manages: boolean;
  earlier: { shared: boolean; mayShare: boolean } | null;
  orders: { id: string; soNumber: string; orderDate: string; status: string; totalValue: string | null }[];
};
export type ChatSummary = { mine: number; unassigned: number; waiting: number; sentThisMonth: number };
export type Template = { id: string; title: string; language: string; category: 'UTILITY' | 'MARKETING'; body: string; variables: string[]; status: string; rejectedReason: string | null };
export type QuickReply = { id: string; title: string; body: string; shopId: string | null };

// ── reports ─────────────────────────────────────────────────────────────────

export type ReportKey = 'month' | 'funnel' | 'money' | 'won_lost' | 'lost_reasons' | 'expected' | 'sources' | 'conversion' | 'salesperson' | 'first_answer' | 'lead_age' | 'followups' | 'tickets' | 'ticket_kinds' | 'forecast' | 'revenue_source';
export type ReportInfo = { key: ReportKey; title: string; formula: string; periodic: boolean };
export type Report = {
  key: ReportKey; title: string; formula: string; from: string | null; to: string | null; asOf: string; note: string | null;
  /** A share opens the records of the column named in `behind`. */
  columns: { key: string; label: string; money: boolean; opens: boolean; behind?: string }[];
  noteOpens?: { row: string; column: string } | null;
  rows: { key: string; label: string; money: boolean; values: Record<string, number | null> }[];
};
export type ReportRecords = { total: number; page: number; limit: number } & ({ of: 'leads'; items: Lead[] } | { of: 'deals'; items: Deal[] } | { of: 'tickets'; items: { id: string; number: number | null; name: string; text: string; owner: string | null; dueAt: string | null }[] });
export type CrmCalendar = {
  month: string;
  timeZone: string;
  followUps: { id: string; leadId: string; day: string; dueAt: string; done: boolean; name: string; note: string | null; owner: string | null }[];
  deals: { id: string; day: string; title: string; value: string | null; owner: string | null }[];
  tasks: { id: string; day: string; title: string; done: boolean; owner: string | null }[];
  meetings?: { id: string; day: string; startsAt: string; title: string; done: boolean; owner: string | null }[];
};
