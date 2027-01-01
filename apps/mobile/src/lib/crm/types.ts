/** What the CRM of the server answers (apps/api/src/modules/crm), as far as the phone shows it. Moments are ISO texts; a day is `YYYY-MM-DD`. */

export type StatusKind = 'NEW' | 'WORKING' | 'QUALIFIED' | 'CONVERTED' | 'CLOSED';
export type StageKind = 'OPEN' | 'WON' | 'LOST';
export type Named = { id: string; name: string };

export type Lead = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  city: string | null;
  organisation: string | null;
  gstin: string | null;
  customerId: string | null;
  need: string;
  productGroup: string | null;
  quantity: string | null;
  budget: string | null;
  neededBy: string | null;
  /** Without what this person may not see. */
  answers: Record<string, unknown>;
  statusKey: string;
  statusKind: StatusKind;
  closedReason: string | null;
  sourceKey: string;
  owner: Named | null;
  shop: Named | null;
  nextFollowUpAt: string | null;
  createdAt: string;
  labels?: string[];
};

export type CallOutcome = 'INTERESTED' | 'WANTS_PRICE' | 'CALL_BACK' | 'NO_ANSWER' | 'NOT_INTERESTED' | 'WRONG_NUMBER';
export type FieldChange = { field: string; from: string | number | boolean | null; to: string | number | boolean | null };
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
};
export type Activity = {
  kind: 'ACTIVITY';
  id: string;
  type: string;
  at: string;
  by: string | null;
  outcome: string | null;
  body: string | null;
  dueAt: string | null;
  doneAt: string | null;
};
export type TimelineEntry = LeadEvent | Activity;

export type LeadDetail = Lead & {
  /** Names behind the answers that are ids, by field key. */
  refs?: Record<string, { name: string }>;
  otherLeads: { id: string; need: string; statusKey: string; createdAt: string }[];
  knownElsewhere: boolean;
  /** This person gives leads of the shop to others. */
  manages: boolean;
  timeline: TimelineEntry[];
};
/** It was saved, and is no longer this person's to see. */
export type GivenAway = { id: string; givenAway: true };
export const isGivenAway = (answer: unknown): answer is GivenAway => (answer as GivenAway | null | undefined)?.givenAway === true;

export type CheckAnswer = { valid: boolean; leads: Lead[]; colleague: boolean; knownElsewhere: boolean };

export type FollowUp = { id: string; dueAt: string; body: string | null };
export type PlannedLead = Lead & { followUp: FollowUp | null };
export type MyDay = { overdue: PlannedLead[]; today: PlannedLead[]; fresh: Lead[]; tasks: { overdue: Task[]; today: Task[] } };

export type TaskRepeat = 'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY';
export type Task = {
  id: string;
  title: string;
  note: string | null;
  dueAt: string;
  repeat: TaskRepeat;
  doneAt: string | null;
  assignee: Named | null;
  createdBy: Named | null;
  shop: Named;
  /** What it hangs on, when this person may open that. */
  about: { kind: 'lead' | 'deal' | 'person' | 'company'; id: string; name: string } | null;
};

export type Deal = {
  id: string;
  title: string;
  pipelineKey: string;
  stageKey: string;
  stageKind: StageKind;
  value: string | null;
  expectedOn: string | null;
  lostReason: string | null;
  lostNote: string | null;
  leadId: string | null;
  nextFollowUpAt: string | null;
  owner: Named | null;
  shop: Named;
  contact: { id: string; name: string; phone: string | null; organisation: string | null };
};
export type DealEvent = {
  id: string;
  type: string;
  stageName: string;
  fromStageKey: string | null;
  data: Record<string, unknown> & { changes?: FieldChange[] };
  actor: string | null;
  createdAt: string;
};
export type DealDetail = Deal & {
  items: { id: string; name: string; quantity: string; price: string | null; stock: string | null }[];
  people: { id: string; name: string; phone: string | null; role: string }[];
  /** A move that waits for somebody's yes. */
  approval: { stageKey: string; approver: string; mine: boolean } | null;
  events: DealEvent[];
};

export type FieldType = 'text' | 'number' | 'date' | 'yes_no' | 'choice' | 'money' | 'phone' | 'email' | 'link' | 'calculated' | 'person' | 'product' | 'file';
export type SetupStage = { key: string; name: string; kind: StageKind; active: boolean };
export type Setup = {
  document: {
    statuses: { key: string; name: string; kind: StatusKind; active: boolean }[];
    sources: { key: string; name: string; active: boolean }[];
    questions: { key: string; label: string }[];
    fields: { key: string; label: string; type: FieldType; active: boolean }[];
    conversion: { askGstin: boolean };
    /** What of the CRM is on for this company. */
    features: { deals: boolean; inbox: boolean; comments: boolean } & Record<string, boolean>;
    pipelines: { key: string; name: string; active: boolean; stages: SetupStage[] }[];
    lostReasons: { key: string; name: string; active: boolean }[];
  };
  /** What this person's role may not see. */
  hiddenFields: string[];
};

export type CustomerMatch = { id: string; customerCode: string; customerName: string; phone: string | null; email: string | null; taxId: string | null; isActive: boolean };

export type Channel = 'PHONE' | 'WHATSAPP' | 'EMAIL' | 'SMS' | 'AI_PHONE';
export type ChatRow = {
  id: string;
  name: string;
  phone: string;
  channel: 'WHATSAPP' | 'EMAIL' | 'WEBSITE';
  state: string;
  owner: Named | null;
  shop: Named | null;
  waitingSince: string | null;
  lastMessageAt: string;
  lead: { id: string; need: string } | null;
  last: { direction: 'IN' | 'OUT' | 'NOTE'; kind: string; body: string } | null;
};
/** `messagesThisMonth`: everything that was written in the chats, by either side. An older server does not say it. */
export type ChatCounts = { mine: number; unassigned: number; waiting: number; messagesThisMonth?: number };
export type MessageStatus = 'RECEIVED' | 'SENDING' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | 'UNKNOWN';
export type ChatMessage = {
  id: string;
  direction: 'IN' | 'OUT' | 'NOTE';
  kind: string;
  body: string;
  status: MessageStatus;
  error: string | null;
  at: string;
  by: string | null;
  byAi: boolean;
  file: { name: string | null; type: string | null; size: number | null } | null;
};
export type Blocked = 'HANDED_OVER' | 'STOPPED' | 'WINDOW_OVER';
export type Chat = Omit<ChatRow, 'last'> & {
  messages: ChatMessage[];
  permissions: { channel: Channel; purpose: string; state: 'YES' | 'NO' | 'UNKNOWN' | 'ENDED' }[];
  windowEndsAt: string | null;
  /** Why a free message cannot go now, or null. */
  blocked: Blocked | null;
  earlier: { shared: boolean } | null;
};
export type QuickReply = { id: string; title: string; body: string };
export type Template = { id: string; title: string; category: string; body: string; variables: string[]; status: string };

export type RecordComment = { id: string; author: Named; body: string | null; createdAt: string; files: { id: string; name: string }[] };
