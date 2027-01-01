import { automationProblems } from './crm-automation-words';
import type { AiSignal, CrmCheckOf, CrmFeature, CrmQuestion, CrmReportKey, CrmRule, CrmSetup, CrmShop, CrmSource, CrmStatusKind, CustomerGroup, OwnerMay, SampleLead } from './crm-setup-api';

export type SetupPart = keyof CrmSetup;
/** Only the parts touched on the page, so loading again keeps them on top of what somebody else saved. */
export type SetupEdits = Partial<CrmSetup>;
export type SetupProblem = { part: SetupPart; message: string };

/** As in the API's schema. */
export const MOST = { statuses: 30, sources: 40, questions: 20, fields: 50, moreFields: 20, checks: 30, assignment: 50, choices: 30, cities: 50, productGroups: 50, pipelines: 10, stages: 20, lostReasons: 30, dealRules: 20, automations: 50, steps: 30, depth: 3, conditions: 5 } as const;
export const NAME_LENGTH = 60;
export const REASON_LENGTH = { min: 3, max: 500 } as const;

export const OWNER_PARTS: { part: OwnerMay; label: string }[] = [
  { part: 'statuses', label: 'Status names and order' },
  { part: 'sources', label: 'Lead sources' },
  { part: 'fields', label: 'Simple fields, up to 10' },
  { part: 'assignment', label: 'Who receives which lead' },
  { part: 'questions', label: 'When a lead is qualified' },
  { part: 'scoring', label: 'What each sign in an enquiry is worth' },
  { part: 'dashboardBoxes', label: 'The boxes of the dashboard' },
  { part: 'automations', label: 'Automations' },
  { part: 'customerMoney', label: 'Money from Accounting on customer pages' },
  { part: 'cleanup', label: 'Cleaning up old closed leads' },
  { part: 'loyalty', label: 'Points for purchases' },
  { part: 'visits', label: 'How long the place of a visit is kept' },
  { part: 'service', label: 'By when a ticket is solved' },
  { part: 'moreFields', label: 'Fields of deals, people and companies' },
  { part: 'checks', label: 'Rules for what may be saved' },
  { part: 'pipelines', label: 'Sales stages and their chances' },
  { part: 'lostReasons', label: 'Why a sale is lost' },
  { part: 'dealRules', label: 'Which deals need an approval' },
];

/** As the server titles them. */
export const REPORTS: { key: CrmReportKey; name: string }[] = [
  { key: 'month', name: 'Against the month before' },
  { key: 'funnel', name: 'Sales funnel' },
  { key: 'money', name: 'Money by stage' },
  { key: 'won_lost', name: 'Won and lost' },
  { key: 'lost_reasons', name: 'Why sales were lost' },
  { key: 'expected', name: 'Money expected' },
  { key: 'sources', name: 'Where leads come from' },
  { key: 'conversion', name: 'Leads that became customers' },
  { key: 'salesperson', name: 'By salesperson' },
  { key: 'first_answer', name: 'First answer' },
  { key: 'lead_age', name: 'How old the open leads are' },
  { key: 'followups', name: 'Follow-ups' },
  { key: 'tickets', name: 'Service tickets now' },
  { key: 'ticket_kinds', name: 'Service by kind' },
  { key: 'forecast', name: 'Forecast against target' },
  { key: 'revenue_source', name: 'Revenue by source' },
];

/** As the server names them for the model. */
export const AI_SIGNALS: Record<AiSignal, string> = {
  saidNeed: 'Said what they need',
  saidBudget: 'Named a budget',
  saidWhen: 'Said when they need it',
  soon: 'Needs it within a month',
  business: 'Buys for a business',
  askedPrice: 'Asked the price or whether it is in stock',
  onlyLooking: 'Is only looking around',
};

export const FEATURES: { key: CrmFeature; label: string; note?: string }[] = [
  { key: 'aiChat', label: 'AI answering new enquiries', note: 'The AI answers new WhatsApp enquiries, asks your questions and passes them to staff. It costs AI money and needs the WhatsApp inbox. Off until you switch it on' },
  { key: 'aiScore', label: 'AI scoring of leads', note: 'New enquiries are marked Hot, Warm or Cold, and doubtful ones go to a call list. It costs AI money. Off until you switch it on' },
  { key: 'import', label: 'Import leads from a file' },
  { key: 'export', label: 'Export leads to a file' },
  { key: 'dashboard', label: 'CRM dashboard' },
  { key: 'quotations', label: 'Quotations from a lead' },
  { key: 'comments', label: 'Comments and files on a lead' },
  { key: 'assistant', label: 'Leads in the AI assistant', note: 'Staff ask the assistant about the leads they may see. It only reads' },
  { key: 'email', label: 'Email in the inbox', note: 'New mail to the company address shows in the inbox and is answered there. Needs the inbox. Off until you switch it on' },
  { key: 'inbox', label: 'WhatsApp inbox', note: "Messages to the company's own WhatsApp number are kept, answered by staff and become leads. Off until you switch it on" },
  { key: 'forms', label: 'Lead forms', note: 'Forms on a page, on the company website and as QR codes, and the WhatsApp link with its campaign. Off until you switch it on' },
  { key: 'hooks', label: 'Leads from other systems', note: 'A secret address per form that another program sends leads to. Off until you switch it on' },
  { key: 'googleLeads', label: 'Leads from Google Ads forms', note: 'Google sends the leads of its ad forms. Off until you switch it on' },
  { key: 'metaLeads', label: 'Leads from Facebook and Instagram forms', note: 'The company connects its Facebook Page. Needs Lead forms on. Off until you switch it on' },
  { key: 'marketplaces', label: 'Leads from IndiaMART, TradeIndia and JustDial', note: 'The shop connects its own seller account, and each enquiry becomes a lead. Off until you switch it on' },
  { key: 'deals', label: 'Deals and sales stages', note: 'Staff follow each sale stage by stage, from offer to won or lost. Off until you switch it on' },
  { key: 'automations', label: 'Automations', note: 'The program follows up, gives leads away and sends approved messages by itself. Off until you switch it on' },
  { key: 'reportBuilder', label: 'Report builder', note: 'Managers build their own reports, put them on the dashboard and have them emailed. Off until you switch it on' },
  { key: 'campaigns', label: 'WhatsApp campaigns', note: 'Groups of customers, and one approved message to those of them who agreed to offers. Needs the inbox and the price of a message. Off until you switch it on' },
  { key: 'care', label: 'After the sale', note: 'Reminders of warranty, service, renewal and buying again, feedback, complaints and referrals. Off until you switch it on' },
  { key: 'serviceDesk', label: 'Service desk', note: 'Complaints get a number, a kind, a priority and a deadline, a late one is told to the manager, and a ticket can be made from a chat or an email. Needs After the sale. Off until you switch it on' },
  { key: 'articles', label: 'Help articles for staff', note: 'Texts that staff look up and put into an answer. Needs the inbox. Off until you switch it on' },
  { key: 'leadCampaigns', label: 'Campaigns to open leads', note: 'Campaigns also go to open leads who agreed to offers, not only to customers. Needs campaigns. Off until you switch it on' },
  { key: 'emailCampaigns', label: 'Offers by email', note: 'Campaigns can go by email, from the company’s own mail server or domain, to people who agreed to offers by email. SoftDigit’s owner has to allow this for a company first. Needs campaigns and Email in the inbox. Off until you switch it on' },
  { key: 'automationEmails', label: 'Emails in automations and series', note: 'An automation or a series can send one of the company’s email texts. An offer needs Offers by email too. Off until you switch it on' },
  { key: 'series', label: 'Series that staff start', note: 'Staff put a lead into a few steps by hand: messages, waits and tasks. It ends when the person answers. Needs Automations. Off until you switch it on' },
  { key: 'siteChat', label: 'Chat box for the website', note: 'Visitors of the company’s website write in a small chat box, and staff answer in the inbox. Needs the inbox. Off until you switch it on' },
  { key: 'insights', label: 'Estimates from past sales', note: 'Sales of the month, customers who may be leaving and what a new one is worth, each beside how good the estimate was. Off until you switch it on' },
  { key: 'meetings', label: 'Meetings', note: 'Staff plan meetings with customers, send invitations by email and see them in their own calendar. Off until you switch it on' },
  { key: 'booking', label: 'Booking page', note: 'A public page where a customer picks a free time. Needs Meetings on, and the spam protection of the lead forms. Off until you switch it on' },
  { key: 'loyalty', label: 'Points and birthdays', note: 'Customers collect points for what they buy. Using points is only written down: it changes no invoice and no price. Off until you switch it on' },
  { key: 'visits', label: 'Visits at customers', note: 'A plan of visits for each day, with check-in and check-out. The place is kept only for a while. Off until you switch it on' },
];

export const PART_LABEL: Record<SetupPart, string> = {
  pack: 'Starter pack',
  packVersion: 'Version of the pack',
  statuses: 'Statuses',
  sources: 'Lead sources',
  questions: 'When a lead is qualified',
  fields: 'Fields',
  moreFields: 'Fields of deals, people and companies',
  checks: 'Rules for what may be saved',
  hidden: 'Who must not see a field',
  layouts: 'The lead page of each role',
  assignment: 'Who receives which lead',
  conversion: 'What happens when a lead becomes a customer',
  shopSeesAll: 'Who sees the leads of a shop',
  customerMoney: 'Money from Accounting on customer pages',
  cleanup: 'Cleaning up old closed leads',
  loyalty: 'Points for purchases',
  visits: 'Visits at customers',
  service: 'By when a ticket is solved',
  emailOffers: 'Offers by email in a day',
  ownerMay: 'What the shop owner may change',
  features: 'Which features are on',
  whatsapp: 'New WhatsApp chats',
  scoring: "What the AI's points are worth",
  ai: 'What the AI is told and marks',
  pipelines: 'Sales stages',
  lostReasons: 'Why a sale is lost',
  dealApproverId: 'Who approves deals',
  dealRules: 'Which deals need an approval',
  staffReports: 'Which reports staff see',
  dashboardBoxes: 'Dashboard boxes',
  automations: 'Automations',
  workingHours: 'Working hours',
};

/** Statuses the program sets by itself: they can be renamed and moved, not switched off. */
const PROGRAM_STATUSES = ['new', 'assigned', 'attempting', 'contacted', 'qualified', 'converted'];
export const setByProgram = (statusKey: string) => PROGRAM_STATUSES.includes(statusKey);

export const STATUS_KIND: Record<CrmStatusKind, string> = {
  NEW: 'New lead',
  WORKING: 'Being worked on',
  QUALIFIED: 'Qualified',
  CONVERTED: 'Became a customer',
  CLOSED: 'Closes the lead',
};

// ── Lists ───────────────────────────────────────────────────────────────────

/** The row one place up (-1) or down (1); the same list when it is already at the end. */
export function moved<T>(rows: T[], index: number, by: -1 | 1): T[] {
  const to = index + by;
  if (index < 0 || index >= rows.length || to < 0 || to >= rows.length) return rows;
  const next = [...rows];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

export const replacedAt = <T>(rows: T[], index: number, row: T): T[] => rows.map((one, i) => (i === index ? row : one));
export const removedAt = <T>(rows: T[], index: number): T[] => rows.filter((_, i) => i !== index);

// Rules have no key of their own and the API takes no extra property, so what tells them apart on the page is kept here.
const ruleIds = new WeakMap<CrmRule, number>();
let lastRuleId = 0;

/** Stays the same while a rule is moved or edited with `editedRule`. */
export function ruleId(rule: CrmRule): number {
  let id = ruleIds.get(rule);
  if (id === undefined) {
    lastRuleId += 1;
    id = lastRuleId;
    ruleIds.set(rule, id);
  }
  return id;
}

export function editedRule(rule: CrmRule, patch: Partial<CrmRule>): CrmRule {
  const next = { ...rule, ...patch };
  ruleIds.set(next, ruleId(rule));
  return next;
}

// ── Keys ────────────────────────────────────────────────────────────────────

const KEY_LENGTH = 40;

/** A key for a new entry, made once from its name: small letters, digits and _, starting with a letter, not taken yet. */
export function keyFromName(name: string, taken: Iterable<string>, fallback: string): string {
  const used = new Set(taken);
  const plain = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  // A name in Tamil or Hindi letters leaves nothing, one like "2nd call" starts with a digit.
  const start = (/^[a-z]/.test(plain) ? plain : [fallback, plain].filter(Boolean).join('_')).slice(0, KEY_LENGTH).replace(/_+$/, '');
  for (let n = 1; ; n += 1) {
    const tail = n === 1 ? '' : `_${n}`;
    const key = start.slice(0, KEY_LENGTH - tail.length) + tail;
    if (!used.has(key)) return key;
  }
}

/** Answers to questions and to fields are stored side by side on a lead, so both draw from one set of keys. */
export const answerKeys = (setup: CrmSetup): string[] => ['need', 'budget', 'needed_by', ...setup.questions.map((one) => one.key), ...setup.fields.map((one) => one.key)];

/** What can be checked besides the shop's own fields, as in the API (crm/setup/checks.ts). */
export const BUILTIN_FIELDS: Record<CrmCheckOf, { key: string; label: string; number?: true }[]> = {
  lead: [{ key: 'budget', label: 'Budget', number: true }, { key: 'quantity', label: 'Quantity' }, { key: 'product_group', label: 'Product group' }, { key: 'needed_by', label: 'Needed by' }],
  deal: [{ key: 'discount', label: 'Discount (%)', number: true }, { key: 'value', label: 'Worth', number: true }, { key: 'expected_on', label: 'Expected by' }],
  person: [{ key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' }, { key: 'city', label: 'City' }],
  company: [{ key: 'gstin', label: 'GSTIN' }, { key: 'city', label: 'City' }],
};

/** Everything a rule can look at. `number`: it can have a limit. */
export function checkedFields(setup: CrmSetup, of: CrmCheckOf): { key: string; label: string; number?: boolean }[] {
  const own = of === 'lead' ? setup.fields.filter((one) => one.type !== 'calculated') : setup.moreFields[of];
  return [...BUILTIN_FIELDS[of], ...own.filter((one) => one.active).map((one) => ({ key: one.key, label: one.label, number: one.type === 'number' || one.type === 'money' }))];
}

/** Why this name cannot be added, or null. */
export function nameProblem(name: string, existing: string[]): string | null {
  const wanted = name.trim().toLowerCase();
  if (wanted === '') return 'Type a name first.';
  return existing.some((one) => one.trim().toLowerCase() === wanted) ? 'There is already one with this name.' : null;
}

// ── Comparing ───────────────────────────────────────────────────────────────

/** Equal by value. The database gives object keys back in another order, so that order does not count. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const [left, right] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => key in right && sameValue(left[key], right[key]));
}

export function samePart(part: SetupPart, a: CrmSetup, b: CrmSetup): boolean {
  // A list of rights: which ones, not in which order.
  if (part === 'ownerMay') return sameValue([...a.ownerMay].sort(), [...b.ownerMay].sort());
  // Which reports staff see has no order; the boxes do.
  if (part === 'staffReports') return sameValue([...a.staffReports].sort(), [...b.staffReports].sort());
  return sameValue(a[part], b[part]);
}

export const changedParts = (a: CrmSetup, b: CrmSetup): SetupPart[] => (Object.keys(PART_LABEL) as SetupPart[]).filter((part) => !samePart(part, a, b));

/**
 * The document with every entry the live setup has: the owner may have added one after the draft was made, and leads
 * may use it. What a status is for, and the type of a field, are as they are live.
 */
export function withLiveEntries(document: CrmSetup, live: CrmSetup): CrmSetup {
  const complete = <T extends { key: string }>(rows: T[], liveRows: T[], keep: (row: T, liveRow: T) => T = (row) => row): T[] => [
    ...rows.map((row) => {
      const same = liveRows.find((one) => one.key === row.key);
      return same ? keep(row, same) : row;
    }),
    ...liveRows.filter((one) => !rows.some((row) => row.key === one.key)),
  ];
  return {
    ...document,
    statuses: complete(document.statuses, live.statuses, (row, liveRow) => (row.kind === liveRow.kind ? row : { ...row, kind: liveRow.kind })),
    sources: complete(document.sources, live.sources),
    questions: complete(document.questions, live.questions),
    fields: complete(document.fields, live.fields, (row, liveRow) => (row.type === liveRow.type ? row : { ...row, type: liveRow.type, choices: liveRow.choices })),
    moreFields: {
      deal: complete(document.moreFields.deal, live.moreFields.deal, (row, liveRow) => ({ ...row, type: liveRow.type })),
      person: complete(document.moreFields.person, live.moreFields.person, (row, liveRow) => ({ ...row, type: liveRow.type })),
      company: complete(document.moreFields.company, live.moreFields.company, (row, liveRow) => ({ ...row, type: liveRow.type })),
    },
    pipelines: complete(document.pipelines, live.pipelines, (row, liveRow) => ({ ...row, stages: complete(row.stages, liveRow.stages, (stage, liveStage) => (stage.kind === liveStage.kind ? stage : { ...stage, kind: liveStage.kind })) })),
    lostReasons: complete(document.lostReasons, live.lostReasons),
  };
}

/** The document as the page shows it: what is saved, with the edits on top. */
export const editedSetup = (saved: CrmSetup, edits: SetupEdits, live: CrmSetup): CrmSetup => withLiveEntries({ ...saved, ...edits }, live);

/** The edits that are still open after a save: what was typed while it ran. */
export function editsAfterSave(edits: SetupEdits, sent: SetupEdits): SetupEdits {
  return Object.fromEntries(Object.entries(edits).filter(([part, value]) => sent[part as SetupPart] !== value));
}

// ── In words ────────────────────────────────────────────────────────────────

/** "a, b and c" */
export function inWords(words: string[], last = 'and'): string {
  return words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} ${last} ${words[words.length - 1]}`;
}

const BUILTIN_WORDS: Record<string, string> = { need: 'the need', budget: 'the budget', needed_by: 'the delivery date' };

export function qualifiedInWords(questions: CrmQuestion[]): string {
  const known = questions.filter((one) => one.needed).map((one) => BUILTIN_WORDS[one.key] ?? `the answer to "${one.label}"`);
  return `In words: a lead is qualified when we know ${inWords(known)}.`;
}

export const versionInWords = (version: number) => (version === 0 ? 'the starter pack' : `version ${version}`);

/** The name of a pack from its key: "retail_starter" is "Retail starter". */
export function packName(key: string): string {
  const words = key.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const isCatchAll = (rule: CrmRule) => rule.shopIds.length + (rule.sources?.length ?? 0) + rule.cities.length + rule.productGroups.length === 0;

export function ruleConditions(rule: CrmRule, shops: CrmShop[], sources: CrmSource[] = []): string {
  if (isCatchAll(rule)) return 'Every lead';
  const shopNames = rule.shopIds.map((id) => shops.find((one) => one.id === id)?.name ?? 'a closed shop');
  const parts = [
    shopNames.length > 0 && `shop is ${inWords(shopNames, 'or')}`,
    Boolean(rule.sources?.length) && `source is ${inWords(rule.sources!.map((key) => sources.find((one) => one.key === key)?.name ?? key), 'or')}`,
    rule.cities.length > 0 && `city is ${inWords(rule.cities, 'or')}`,
    rule.productGroups.length > 0 && `product group is ${inWords(rule.productGroups, 'or')}`,
  ].filter((one) => one !== false);
  const text = parts.join(', and ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ── People ──────────────────────────────────────────────────────────────────

/** Who can be given the leads of these shops, each once, by name. No shops means all of them. */
export function peopleOf(shops: CrmShop[], shopIds: string[] = []): { id: string; name: string }[] {
  const people = new Map(shops.filter((shop) => shopIds.length === 0 || shopIds.includes(shop.id)).flatMap((shop) => shop.people.map((one) => [one.id, one] as const)));
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export type RulePerson = { id: string; name: string | null; fits: boolean };

/** The people a rule names. `name` is null for somebody who cannot work leads any more; `fits` is false in other shops. */
export function rulePeople(rule: CrmRule, shops: CrmShop[]): RulePerson[] {
  const [all, able] = [peopleOf(shops), new Set(peopleOf(shops, rule.shopIds).map((one) => one.id))];
  return rule.userIds.map((id) => ({ id, name: all.find((one) => one.id === id)?.name ?? null, fits: able.has(id) }));
}

export function ruleReceivers(rule: CrmRule, shops: CrmShop[]): string {
  const names = rulePeople(rule, shops).map((one) => one.name ?? 'somebody who left');
  if (names.length === 0) return 'Nobody chosen yet';
  return `${inWords(names)}${names.length > 1 ? ', in turn' : ''}`;
}

// ── Checks before saving ────────────────────────────────────────────────────

/** What the API would refuse, said before it is sent. The API checks again. */
export function setupProblems(setup: CrmSetup, shops: CrmShop[], customerGroups: CustomerGroup[] = []): SetupProblem[] {
  const problems: SetupProblem[] = [];
  const add = (part: SetupPart, message: string) => problems.push({ part, message });
  const blank = (names: string[]) => names.some((name) => name.trim() === '');

  if (blank(setup.sources.map((one) => one.name))) add('sources', 'Give every source a name.');
  if (!setup.sources.some((one) => one.active)) add('sources', 'Keep at least one source on.');
  if (blank(setup.statuses.map((one) => one.name))) add('statuses', 'Give every status a name.');
  if (!setup.statuses.some((one) => one.active && one.kind === 'CLOSED')) add('statuses', 'Keep at least one status on that closes a lead.');
  if (blank(setup.fields.map((one) => one.label))) add('fields', 'Give every field a name.');
  for (const field of setup.fields) if (field.type === 'choice' && field.choices.length === 0) add('fields', `Give "${field.label}" at least one choice.`);
  for (const field of setup.fields) if (field.type === 'calculated' && !field.formula?.trim()) add('fields', `Say how "${field.label}" is worked out.`);
  for (const field of Object.values(setup.moreFields).flat()) {
    if (field.label.trim() === '') add('moreFields', 'Give every field a name.');
    if (field.type === 'choice' && field.choices.length === 0) add('moreFields', `Give "${field.label}" at least one choice.`);
  }
  setup.checks.forEach((check, i) => {
    if (!check.active) return;
    const field = checkedFields(setup, check.of).find((one) => one.key === check.field);
    if (!field) add('checks', `Rule ${i + 1} is about a field that is not there or switched off.`);
    else if (check.is !== 'filled' && check.value === null) add('checks', `Rule ${i + 1}: type the limit.`);
  });
  // The owner added a field that got the key of a question added here meanwhile.
  for (const field of setup.fields) if (setup.questions.some((one) => one.key === field.key)) add('fields', `"${field.label}" is a question and a field at once. Remove the new one and add it under another name.`);
  setup.assignment.forEach((rule, i) => {
    if (rule.userIds.length === 0) add('assignment', `Rule ${i + 1}: choose who receives the lead.`);
    if (rulePeople(rule, shops).some((one) => one.name === null)) add('assignment', `Rule ${i + 1} names somebody who cannot work leads any more. Remove them.`);
  });
  if (blank(setup.pipelines.flatMap((one) => [one.name, ...one.stages.map((stage) => stage.name)]))) add('pipelines', 'Give every pipeline and stage a name.');
  if (!setup.pipelines.some((one) => one.active)) add('pipelines', 'Keep at least one pipeline on.');
  if (!setup.dealApproverId && setup.pipelines.some((one) => one.active && one.stages.some((stage) => stage.active && stage.needs.approval))) add('dealApproverId', 'Name who approves deals.');
  const people = new Set(peopleOf(shops).map((one) => one.id));
  setup.dealRules.forEach((rule, i) => {
    if (!Number.isFinite(rule.from) || rule.from <= 0 || (rule.by === 'discount' && rule.from > 100)) add('dealRules', `Approval rule ${i + 1}: type the limit.`);
    if (rule.approverIds.length === 0) add('dealRules', `Approval rule ${i + 1}: choose who approves.`);
    if (rule.approverIds.some((id) => !people.has(id))) add('dealRules', `Approval rule ${i + 1} names somebody who cannot work leads any more. Choose another.`);
  });
  for (const pipeline of setup.pipelines) {
    for (const [kind, word] of [['OPEN', 'open'], ['WON', 'won'], ['LOST', 'lost']] as const) if (!pipeline.stages.some((one) => one.active && one.kind === kind)) add('pipelines', `Keep a stage on in "${pipeline.name}" for a deal that is ${word}.`);
    for (const stage of pipeline.stages) if (!Number.isInteger(stage.chance) || stage.chance < 0 || stage.chance > 100) add('pipelines', `Type the chance of "${stage.name}" as a whole number up to 100.`);
  }
  if (blank(setup.lostReasons.map((one) => one.name))) add('lostReasons', 'Give every reason a name.');
  if (!setup.lostReasons.some((one) => one.active)) add('lostReasons', 'Keep at least one reason on.');
  const { points, hotFrom, warmFrom } = setup.scoring;
  const whole = (value: number, from: number, to: number) => Number.isInteger(value) && value >= from && value <= to;
  if (!Object.values(points).every((one) => whole(one, -100, 100))) add('scoring', 'Give each sign a whole number from -100 to 100.');
  if (!whole(hotFrom, 1, 700) || !whole(warmFrom, 0, 700)) add('scoring', 'Type where Hot and Warm start as whole numbers.');
  else if (warmFrom > hotFrom) add('scoring', 'Warm has to start below Hot.');
  if (!whole(setup.ai.monthlyRuns, 0, 100_000)) add('ai', 'Type the AI checks a month as a whole number up to 100000.');
  if (!whole(setup.ai.askLimit, 1, 20)) add('ai', 'Type the questions before a person takes over as a number from 1 to 20.');
  if (!whole(setup.ai.quietHours, 1, 22)) add('ai', 'Type the hours without an answer as a number from 1 to 22.');
  if (!Object.values(setup.service.hours).every((one) => whole(one, 1, 720))) add('service', 'Type the hours until a ticket is solved as whole numbers from 1 to 720.');
  if (!whole(setup.emailOffers.aDay, 1, 5_000)) add('emailOffers', 'Type the offers by email in a day as a whole number up to 5000.');
  for (const problem of automationProblems(setup.automations)) add('automations', problem);
  const { days, from, to } = setup.workingHours;
  if (days.length === 0) add('workingHours', 'Tick at least one working day.');
  if (!from || !to || from >= to) add('workingHours', 'Working hours end after they start.');
  const { customerGroupId } = setup.conversion;
  if (customerGroupId && !customerGroups.some((one) => one.id === customerGroupId)) add('conversion', 'New customers are put in a group that can no longer be used. Choose another one.');
  return problems;
}

/** Questions a sample lead must answer besides the need, the budget and the delivery date, which have their own box. */
export const extraQuestions = (questions: CrmQuestion[]) => questions.filter((one) => one.needed && !(one.key in BUILTIN_WORDS));

const filled = (values: Record<string, string | undefined>) => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value?.trim() ?? '']).filter(([, value]) => value !== ''));

/** A sample as the API takes it: what is empty is left out, because an empty shop is not a shop. */
export function sampleToSend({ answers, ...sample }: Required<Omit<SampleLead, 'source'>> & Pick<SampleLead, 'source'>, questions: CrmQuestion[]): SampleLead {
  const asked = extraQuestions(questions).map((one) => one.key);
  const given = filled(Object.fromEntries(Object.entries(answers).filter(([key]) => asked.includes(key))));
  return { ...filled(sample), ...(Object.keys(given).length > 0 ? { answers: given } : {}) };
}
