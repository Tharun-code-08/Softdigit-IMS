import { CrmStageKind } from '@prisma/client';
import { calendarDateIn, toDateOnly } from '../../../common/utils/business-date';
import type { Hidden } from '../access/hidden-fields';
import { calculated } from '../leads/calculated';
import { REF_TYPES, type Ref } from '../leads/field-refs';
import type { CrmSetup } from '../setup/crm-setup.schema';

/**
 * The only things a report can be made of. A report names fields from these lists and nothing else: nobody writes a
 * query of their own, and a field that is hidden from the reader is not in their list.
 */
export type FieldKind = 'text' | 'number' | 'date' | 'choice';
/** `adds: false` is a figure that cannot be added up here, because it would be counted more than once. */
export type ReportField = { key: string; label: string; kind: FieldKind; groups: boolean; adds?: false };
export type Value = string | number | null;
export type ReportRecord = Record<string, Value>;
export const DATASETS = ['leads', 'deals', 'leads_deals', 'calls', 'tasks', 'campaigns', 'complaints'] as const;
export type Dataset = (typeof DATASETS)[number];

/** What the lines of a report are called when they are counted. */
export const COUNTED: Record<Dataset, string> = { leads: 'Leads', deals: 'Deals', leads_deals: 'Lines', calls: 'Calls', tasks: 'Tasks', campaigns: 'Campaigns', complaints: 'Complaints' };

/** A company's own field has its key with `f_` before it, so it never stands for one of the CRM's. */
export const OWN = 'f_';

const field = (key: string, label: string, kind: FieldKind, groups = kind !== 'number'): ReportField => ({ key, label, kind, groups });
const LEAD_FIELDS: ReportField[] = [
  field('name', 'Name', 'text', false), field('company', 'Company', 'text'), field('phone', 'Phone', 'text', false), field('email', 'Email', 'text', false), field('city', 'City', 'text'),
  field('need', 'Needs', 'text', false), field('product_group', 'Product group', 'choice'), field('quantity', 'Quantity', 'text', false), field('budget', 'Budget', 'number'), field('needed_by', 'Needed by', 'date'),
  field('status', 'Status', 'choice'), field('temperature', 'Temperature', 'choice'), field('source', 'Source', 'choice'), field('owner', 'Owner', 'choice'), field('shop', 'Shop', 'choice'),
  field('added', 'Added', 'date'), field('converted', 'Became a customer', 'date'), field('follow_up', 'Next follow-up', 'date'),
];
const DEAL_FIELDS: ReportField[] = [
  field('title', 'Deal', 'text', false), field('name', 'Person', 'text', false), field('company', 'Company', 'text'), field('value', 'Worth', 'number'), field('chance', 'Chance %', 'number'),
  field('expected', 'Expected', 'date'), field('pipeline', 'Pipeline', 'choice'), field('stage', 'Stage', 'choice'), field('state', 'Open, won or lost', 'choice'), field('lost_reason', 'Why lost', 'choice'),
  field('owner', 'Owner', 'choice'), field('shop', 'Shop', 'choice'), field('added', 'Added', 'date'), field('closed', 'Closed', 'date'),
];

/** A deal beside its lead: its fields have names of their own, so that none stands for one of the lead. */
const BESIDE: ReportField[] = [
  field('deal_title', 'Deal', 'text', false), field('deal_value', 'Deal worth', 'number'), field('deal_won', 'Worth won', 'number'), field('deal_state', 'Deal open, won or lost', 'choice'), field('deal_stage', 'Deal stage', 'choice'),
  field('deal_pipeline', 'Pipeline', 'choice'), field('deal_lost_reason', 'Why lost', 'choice'), field('deal_owner', 'Owner of the deal', 'choice'), field('deal_added', 'Deal added', 'date'), field('deal_expected', 'Deal expected', 'date'), field('deal_closed', 'Deal closed', 'date'),
];
const CALL_FIELDS: ReportField[] = [
  field('called', 'Called', 'date'), field('by', 'Who called', 'choice'), field('outcome', 'Result', 'choice'), field('name', 'Person', 'text', false), field('company', 'Company', 'text'), field('note', 'Note', 'text', false),
  field('owner', 'Owner of the lead', 'choice'), field('source', 'Source of the lead', 'choice'), field('status', 'Status of the lead', 'choice'), field('shop', 'Shop', 'choice'),
];
const TASK_FIELDS: ReportField[] = [
  field('title', 'Task', 'text', false), field('state', 'Open, late or done', 'choice'), field('assignee', 'Who does it', 'choice'), field('given_by', 'Given by', 'choice'), field('shop', 'Shop', 'choice'), field('note', 'Note', 'text', false),
  field('due', 'Due', 'date'), field('done', 'Done', 'date'), field('added', 'Added', 'date'),
];
const CAMPAIGN_FIELDS: ReportField[] = [
  field('name', 'Campaign', 'text'), field('state', 'State', 'choice'), field('shop', 'Shop', 'choice'), field('people', 'People on the list', 'number'), field('sent', 'Sent', 'number'), field('delivered', 'Delivered', 'number'), field('read', 'Read', 'number'),
  field('answered', 'Answered', 'number'), field('stopped', 'Asked for no more', 'number'), field('failed', 'Not sent, or not sure', 'number'), field('added', 'Added', 'date'), field('approved', 'Approved', 'date'), field('finished', 'Finished', 'date'),
];
const COMPLAINT_FIELDS: ReportField[] = [
  field('customer', 'Customer', 'text'), field('text', 'Complaint', 'text', false), field('state', 'Open or solved', 'choice'), field('owner', 'Who takes care', 'choice'), field('shop', 'Shop', 'choice'), field('rating', 'Mark given (1 to 5)', 'number'),
  field('days', 'Days until solved', 'number'), field('solution', 'Solution', 'text', false), field('added', 'Added', 'date'), field('solved', 'Solved', 'date'),
];
const FIXED: Partial<Record<Dataset, ReportField[]>> = { deals: DEAL_FIELDS, calls: CALL_FIELDS, tasks: TASK_FIELDS, campaigns: CAMPAIGN_FIELDS, complaints: COMPLAINT_FIELDS };

/** The fields of a report's records, as this reader has them. */
export function reportFields(setup: Pick<CrmSetup, 'fields'>, dataset: Dataset, hidden: Hidden): ReportField[] {
  const fixed = FIXED[dataset];
  if (fixed) return fixed;
  const own = setup.fields.filter((one) => one.active).map((one) => {
    const kind: FieldKind = one.type === 'number' || one.type === 'money' || one.type === 'calculated' ? 'number' : one.type === 'date' ? 'date' : one.type === 'choice' || one.type === 'yes_no' || one.type === 'person' || one.type === 'product' ? 'choice' : 'text';
    return { ...field(`${OWN}${one.key}`, one.label, kind, kind === 'choice' || kind === 'date'), own: one.key };
  });
  // Of the CRM's own fields only the budget can be hidden; a company's field may well share a name with another of them.
  const ofLead: ReportField[] = [...LEAD_FIELDS.filter((one) => !isHidden(hidden, one.key)), ...own.filter((one) => !hidden.has(one.own)).map(({ own: _own, ...one }) => one)];
  // A lead with two deals stands on two lines: its budget added up would count twice.
  return dataset === 'leads_deals' ? [...ofLead.map((one): ReportField => (one.kind === 'number' ? { ...one, adds: false } : one)), ...BESIDE] : ofLead;
}

/** Whether a name in a report stands for something this reader must not see. */
export const isHidden = (hidden: Hidden, key: string): boolean => (key.startsWith(OWN) ? hidden.has(key.slice(OWN.length)) : key === 'budget' && hidden.has(key));

const dayIn = (instant: Date | null, timeZone: string) => (instant ? toDateOnly(calendarDateIn(instant, timeZone)).toISOString().slice(0, 10) : null);
const dateOnly = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;
const who = (person: { name: string | null; email: string } | null) => (person ? person.name || person.email : null);
const named = (list: { key: string; name: string }[], key: string | null) => (key ? (list.find((one) => one.key === key)?.name ?? key) : null);
const HEAT: Readonly<Record<string, string>> = { HOT: 'Hot', WARM: 'Warm', COLD: 'Cold' };
const STATE: Readonly<Record<CrmStageKind, string>> = { OPEN: 'Open', WON: 'Won', LOST: 'Lost' };

export type LeadSource = {
  need: string; productGroup: string | null; quantity: string | null; budget: unknown; neededBy: Date | null; answers: unknown; statusKey: string; temperature: string | null; sourceKey: string;
  createdAt: Date; convertedAt: Date | null; nextFollowUpAt: Date | null;
  contact: { name: string; phone: string | null; email: string | null; city: string | null; organisation: { name: string } | null };
  owner: { name: string | null; email: string } | null;
  shop: { shopName: string } | null;
};

/** One lead as a report reads it. A hidden value is never put in, so nothing later can show it. */
export function leadRecord(setup: CrmSetup, row: LeadSource, hidden: Hidden, refs: ReadonlyMap<string, Ref>, timeZone: string): ReportRecord {
  const out: ReportRecord = {
    name: row.contact.name, company: row.contact.organisation?.name ?? null, phone: row.contact.phone, email: row.contact.email, city: row.contact.city,
    need: row.need, product_group: row.productGroup, quantity: row.quantity, budget: hidden.has('budget') || row.budget === null ? null : Number(row.budget), needed_by: dateOnly(row.neededBy),
    status: named(setup.statuses, row.statusKey), temperature: row.temperature ? (HEAT[row.temperature] ?? row.temperature) : null, source: named(setup.sources, row.sourceKey), owner: who(row.owner), shop: row.shop?.shopName ?? null,
    added: dayIn(row.createdAt, timeZone), converted: dayIn(row.convertedAt, timeZone), follow_up: dayIn(row.nextFollowUpAt, timeZone),
  };
  const answers = (row.answers ?? {}) as Record<string, unknown>;
  const worked = calculated(setup, row, hidden);
  for (const own of setup.fields) {
    if (!own.active || hidden.has(own.key)) continue;
    const raw = own.type === 'calculated' ? worked[own.key] : answers[own.key];
    let value: Value = null;
    if (raw === null || raw === undefined || raw === '') value = null;
    else if ((REF_TYPES as readonly string[]).includes(own.type)) value = refs.get(String(raw))?.name ?? null;
    else if (typeof raw === 'boolean') value = raw ? 'Yes' : 'No';
    else if (own.type === 'number' || own.type === 'money' || own.type === 'calculated') value = Number.isFinite(Number(raw)) ? Number(raw) : null;
    else value = String(raw);
    out[`${OWN}${own.key}`] = value;
  }
  return out;
}

/** The deal under its own names, or nothing of one. What a deal is worth counts as won only when it is. */
export function leadDealRecord(lead: ReportRecord, deal: ReportRecord | null, won: boolean): ReportRecord {
  const of = (key: string) => deal?.[key] ?? null;
  return {
    ...lead, deal_title: of('title'), deal_value: of('value'), deal_won: won ? of('value') : null, deal_state: of('state'), deal_stage: of('stage'), deal_pipeline: of('pipeline'), deal_lost_reason: of('lost_reason'),
    deal_owner: of('owner'), deal_added: of('added'), deal_expected: of('expected'), deal_closed: of('closed'),
  };
}

type Who = { name: string | null; email: string } | null;
const OUTCOME: Readonly<Record<string, string>> = { INTERESTED: 'Interested', WANTS_PRICE: 'Wants a price', CALL_BACK: 'Call back later', NO_ANSWER: 'No answer', NOT_INTERESTED: 'Not interested', WRONG_NUMBER: 'Wrong number' };

export function callRecord(setup: CrmSetup, row: { outcome: string | null; body: string | null; createdAt: Date; createdBy: Who; lead: { sourceKey: string; statusKey: string; contact: { name: string; organisation: { name: string } | null }; owner: Who; shop: { shopName: string } | null } }, timeZone: string): ReportRecord {
  const { lead } = row;
  return {
    called: dayIn(row.createdAt, timeZone), by: who(row.createdBy), outcome: row.outcome ? (OUTCOME[row.outcome] ?? row.outcome) : null, name: lead.contact.name, company: lead.contact.organisation?.name ?? null, note: row.body,
    owner: who(lead.owner), source: named(setup.sources, lead.sourceKey), status: named(setup.statuses, lead.statusKey), shop: lead.shop?.shopName ?? null,
  };
}

export function taskRecord(row: { title: string; note: string | null; dueAt: Date; doneAt: Date | null; createdAt: Date; assignee: Who; createdBy: Who; shop: { shopName: string } }, timeZone: string, today: string): ReportRecord {
  const due = dayIn(row.dueAt, timeZone)!;
  return { title: row.title, state: row.doneAt ? 'Done' : due < today ? 'Late' : 'Open', assignee: who(row.assignee), given_by: who(row.createdBy), shop: row.shop.shopName, note: row.note, due, done: dayIn(row.doneAt, timeZone), added: dayIn(row.createdAt, timeZone) };
}

type Recipients = { state: string; _all: number; deliveredAt: number; readAt: number; answeredAt: number; stoppedAt: number };
const CAMPAIGN_STATE: Readonly<Record<string, string>> = { DRAFT: 'Draft', RUNNING: 'Being sent', STOPPED: 'Stopped', DONE: 'Finished' };

/** Counted as the page of the campaign counts them. */
export function campaignRecord(row: { name: string; state: string; people: number | null; createdAt: Date; approvedAt: Date | null; finishedAt: Date | null; shop: { shopName: string } }, recipients: Recipients[], timeZone: string): ReportRecord {
  const sum = (key: Exclude<keyof Recipients, 'state'>, ...states: string[]) => recipients.filter((one) => states.length === 0 || states.includes(one.state)).reduce((all, one) => all + one[key], 0);
  return {
    name: row.name, state: CAMPAIGN_STATE[row.state] ?? row.state, shop: row.shop.shopName, people: row.people, sent: sum('_all', 'SENT'), delivered: sum('deliveredAt'), read: sum('readAt'), answered: sum('answeredAt'), stopped: sum('stoppedAt'), failed: sum('_all', 'SKIPPED', 'FAILED', 'UNKNOWN'),
    added: dayIn(row.createdAt, timeZone), approved: dayIn(row.approvedAt, timeZone), finished: dayIn(row.finishedAt, timeZone),
  };
}

const COMPLAINT_STATE: Readonly<Record<string, string>> = { OPEN: 'Open', WORKING: 'Being worked on', SOLVED: 'Solved' };
export function complaintRecord(row: { text: string; state: string; solution: string | null; createdAt: Date; solvedAt: Date | null; customer: { customerName: string } | null; contact: { name: string } | null; feedback: { rating: number | null } | null }, { owner, shop }: { owner: Who; shop: { shopName: string } | null }, timeZone: string): ReportRecord {
  const [added, solved] = [dayIn(row.createdAt, timeZone)!, dayIn(row.solvedAt, timeZone)];
  return {
    customer: row.customer?.customerName ?? row.contact?.name ?? null, text: row.text, state: COMPLAINT_STATE[row.state] ?? row.state, owner: who(owner), shop: shop?.shopName ?? null, rating: row.feedback?.rating ?? null,
    days: solved ? Math.round((Date.parse(solved) - Date.parse(added)) / 86_400_000) : null, solution: row.solution, added, solved,
  };
}

export type DealSource = {
  title: string; value: unknown; expectedOn: Date | null; pipelineKey: string; stageKey: string; stageKind: CrmStageKind; lostReason: string | null; createdAt: Date; closedAt: Date | null;
  contact: { name: string; organisation: { name: string } | null };
  owner: { name: string | null; email: string } | null;
  shop: { shopName: string } | null;
};

export function dealRecord(setup: CrmSetup, row: DealSource, timeZone: string): ReportRecord {
  const pipeline = setup.pipelines.find((one) => one.key === row.pipelineKey);
  const stage = pipeline?.stages.find((one) => one.key === row.stageKey);
  return {
    title: row.title, name: row.contact.name, company: row.contact.organisation?.name ?? null, value: row.value === null ? null : Number(row.value), chance: stage?.chance ?? null,
    expected: dateOnly(row.expectedOn), pipeline: pipeline?.name ?? row.pipelineKey, stage: stage?.name ?? row.stageKey, state: STATE[row.stageKind], lost_reason: named(setup.lostReasons, row.lostReason),
    owner: who(row.owner), shop: row.shop?.shopName ?? null, added: dayIn(row.createdAt, timeZone), closed: dayIn(row.closedAt, timeZone),
  };
}
