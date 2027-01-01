import type { Activity, Deal, DealEvent, FieldChange, FieldType, LeadEvent, Setup, TimelineEntry } from '@/lib/crm/types';
import { plainDayText, whenText } from '@/lib/crm/when';
import { money, OUTCOMES, stageName, statusName } from '@/lib/crm/words';

/** What happened to a lead and to a deal, in the words of the website (features/crm/history.ts). */

type Doc = Setup['document'] | undefined;
export type HistoryIcon = 'call' | 'note' | 'follow-up' | 'person' | 'added' | 'status' | 'customer' | 'quotation' | 'change';
export type HistoryItem = { id: string; icon: HistoryIcon; title: string; text: string; at: string; by: string | null };
type Said = Pick<HistoryItem, 'icon' | 'title' | 'text'>;

const QUOTED: Record<string, (number: string) => string> = {
  SENT: (number) => `Quotation ${number} was sent`,
  ACCEPTED: (number) => `The customer accepted quotation ${number}`,
  USER_REQUESTED: (number) => `The customer asked for a better price on quotation ${number}`,
  REFUSED: (number) => `The customer said no to quotation ${number}`,
  CANCELLED: (number) => `Quotation ${number} was cancelled`,
  CONVERTED: (number) => `Quotation ${number} became an order`,
  EXPIRED: (number) => `Quotation ${number} ran out`,
};
const MEETING_NEWS: Record<string, string> = { PLANNED: 'Meeting planned', BOOKED: 'The customer booked a meeting', MOVED: 'Meeting moved', HELD: 'Meeting took place', NO_SHOW: 'Nobody came to the meeting', CANCELLED: 'Meeting cancelled' };
const TAKEN_BACK: Record<string, string> = { label: 'Label taken back', points: 'Points taken back', owner: 'Assignment taken back', answers: 'AI answers taken back', task: 'Automatic follow-up taken back' };
const FIELD: Record<string, string> = { need: 'need', productGroup: 'product group', quantity: 'quantity', budget: 'budget', neededBy: 'needed by', name: 'name', phone: 'phone', email: 'email', city: 'city', organisationId: 'company', organisation: 'company', gstin: 'GSTIN' };
const DEAL_FIELD: Record<string, string> = { title: 'name', expectedOn: 'expected date', value: 'worth', items: 'products' };

const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');
const capital = (word: string) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
const joined = (...parts: string[]) => parts.filter(Boolean).join('. ');

/** One value of a change, as a person reads it. */
export function valueText(value: FieldChange['to'], type?: FieldType): string {
  if (value === null || value === '') return 'empty';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (type === 'money') return money(value);
  return type === 'date' ? plainDayText(String(value)) : String(value);
}

const nameOf = (doc: Doc, key: string) => FIELD[key] ?? [...(doc?.fields ?? []), ...(doc?.questions ?? [])].find((one) => one.key === key)?.label ?? key;
const typeOf = (doc: Doc, key: string): FieldType | undefined => (key === 'budget' ? 'money' : key === 'neededBy' ? 'date' : doc?.fields.find((one) => one.key === key)?.type);

/** "Budget: ₹10,000 → ₹20,000", one line for each. The server has left out the fields this person may not see. */
const leadChanges = (doc: Doc, changes: FieldChange[]) => changes.map(({ field, from, to }) => `${capital(nameOf(doc, field))}: ${valueText(from, typeOf(doc, field))} → ${valueText(to, typeOf(doc, field))}`).join('\n');

function ofActivity(one: Activity): Said {
  const said = one.body ?? '';
  if (one.type === 'CALL') {
    if (one.outcome === 'NO_ANSWER') return { icon: 'call', title: 'Call, no answer', text: said };
    if (one.outcome === 'WRONG_NUMBER') return { icon: 'call', title: 'Call, wrong number', text: said };
    return { icon: 'call', title: 'Call answered', text: joined(OUTCOMES.find((outcome) => outcome.value === one.outcome)?.label ?? '', said) };
  }
  if (one.type === 'FOLLOW_UP') return { icon: 'follow-up', title: one.doneAt ? 'Follow-up done' : 'Follow-up planned', text: joined(one.dueAt ? whenText(one.dueAt) : '', said) };
  return { icon: 'note', title: 'Note', text: said };
}

function ofEvent(one: LeadEvent, doc: Doc): Said {
  const data = one.data ?? {};
  // "Rule 2" is the second rule of the CRM settings.
  const rule = one.rule ? `By the shop's ${one.rule.toLowerCase()}` : '';
  const enquiry = [text(data.source), text(data.need) && `“${text(data.need)}”`].filter(Boolean).join(': ');
  switch (one.type) {
    case 'CREATED': return { icon: 'added', title: data.importId ? 'Lead imported' : 'Lead added', text: enquiry };
    case 'ENQUIRED_AGAIN': return { icon: 'added', title: 'Enquired again', text: enquiry };
    case 'OWNER': return { icon: 'person', title: text(data.to) ? `Given to ${text(data.to)}` : 'Put back to the unassigned leads', text: joined(text(data.from) && `Before: ${text(data.from)}`, rule) };
    case 'SHOP': return { icon: 'person', title: `Given to the shop ${text(data.to)}`, text: '' };
    case 'STATUS': return { icon: 'status', title: `Status: ${statusName(doc, one.toStatusKey)}${one.undone ? ' (taken back)' : ''}`, text: joined(one.fromStatusKey ? `Before: ${statusName(doc, one.fromStatusKey)}` : '', text(data.reason), one.rule ?? '') };
    case 'UNDO': return { icon: 'status', title: TAKEN_BACK[text(data.what)] ?? 'Status taken back', text: one.toStatusKey ? `Now: ${statusName(doc, one.toStatusKey)}` : '' };
    case 'CHANGED': {
      if (data.label) return { icon: 'change', title: `Label added: ${text(data.label)}`, text: one.rule ?? '' };
      if (data.unlabel) return { icon: 'change', title: `Label taken off: ${text(data.unlabel)}`, text: '' };
      if (data.points !== undefined) return { icon: 'change', title: `Points ${Number(data.points) > 0 ? '+' : ''}${text(data.points)}`, text: one.rule ?? '' };
      const changes = Array.isArray(data.changes) ? (data.changes as FieldChange[]) : [];
      const fields = text(data.fields).split(', ').filter(Boolean).map((key) => nameOf(doc, key)).join(', ');
      return { icon: 'change', title: data.ai ? 'Filled in by the AI' : 'Details changed', text: changes.length > 0 ? leadChanges(doc, changes) : fields };
    }
    case 'CONVERTED': return { icon: 'customer', title: 'Made a customer', text: [text(data.customer), text(data.code) && `(${text(data.code)})`].filter(Boolean).join(' ') };
    case 'QUOTATION': return { icon: 'quotation', title: QUOTED[text(data.state)]?.(text(data.number)) ?? `Quotation ${text(data.number)}`, text: '' };
    case 'EMAIL': return { icon: 'note', title: 'Email sent', text: text(data.subject) };
    case 'DELETED': return { icon: 'change', title: 'Moved to the Bin', text: one.rule ?? '' };
    case 'RESTORED': return { icon: 'change', title: 'Restored from the Bin', text: one.rule ?? '' };
    case 'LEADS_MERGED': return { icon: 'change', title: data.kept ? 'Another lead was merged into this one' : 'Merged into another lead', text: text(data.need) && `“${text(data.need)}”` };
    case 'MERGED': return { icon: 'person', title: 'Two people merged', text: `${text(data.from)} into ${text(data.into)}` };
    case 'MEETING': return { icon: 'person', title: `${MEETING_NEWS[text(data.what)] ?? 'Meeting'}: ${text(data.title)}`, text: joined(text(data.at) && whenText(text(data.at)), text(data.outcome)) };
    case 'VISIT': return { icon: 'person', title: data.met ? 'Visited them' : 'Visited, and met nobody', text: text(data.outcome) };
    default: return { icon: 'change', title: 'Changed', text: '' };
  }
}

/** The history of a lead, newest first, as the server sends it. */
export const historyOf = (timeline: readonly TimelineEntry[], doc: Doc): HistoryItem[] =>
  timeline.map((one) => ({ id: one.id, ...(one.kind === 'EVENT' ? ofEvent(one, doc) : ofActivity(one)), at: one.at, by: one.by }));

/** The first follow-up that is still open. */
export function nextFollowUp(timeline: readonly TimelineEntry[]): { id: string; dueAt: string; body: string | null } | null {
  const open = timeline.flatMap((one) => (one.kind === 'ACTIVITY' && one.type === 'FOLLOW_UP' && one.doneAt === null && one.dueAt !== null ? [{ id: one.id, dueAt: one.dueAt, body: one.body }] : []));
  return open.sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0] ?? null;
}

/** What a person of the customer has to say in a deal. */
const ROLE: Record<string, string> = { DECIDES: 'Decides', PAYS: 'Pays', USES: 'Uses it', OTHER: 'Has a say' };
export const roleText = (role: string) => ROLE[role] ?? '';

function ofDeal(event: DealEvent, deal: Pick<Deal, 'pipelineKey'>, doc: Doc): Said {
  const { data } = event;
  const stageOf = (key: string | null) => stageName(doc, deal, key);
  if (event.type === 'CREATED') return { icon: 'added', title: `Deal made in ${event.stageName}`, text: '' };
  if (event.type === 'QUOTATION') return { icon: 'quotation', title: QUOTED[text(data.state)]?.(text(data.number)) ?? `Quotation ${text(data.number)}`, text: money(text(data.total)) };
  if (event.type === 'DELETED') return { icon: 'change', title: 'Moved to the Bin', text: '' };
  if (event.type === 'RESTORED') return { icon: 'change', title: 'Restored from the Bin', text: text(data.why) };
  if (event.type === 'MEETING') return { icon: 'person', title: `${MEETING_NEWS[text(data.what)] ?? 'Meeting'}: ${text(data.title)}`, text: joined(text(data.at) && whenText(text(data.at)), text(data.outcome)) };
  if (event.type === 'DEALS_MERGED') return { icon: 'change', title: 'Another deal was merged into this one', text: text(data.from) };
  if (event.type === 'MERGED') return data.back ? { icon: 'change', title: 'The stages were taken apart again', text: `Back in ${text(data.to)}` } : { icon: 'change', title: `${text(data.from)} became part of ${text(data.to)}`, text: 'The deal moved with it' };
  if (event.type === 'APPROVAL') {
    return data.state === 'asked'
      ? { icon: 'status', title: `Asked to move it to ${text(data.to)}`, text: `${text(data.approver)} decides` }
      : { icon: 'status', title: 'The move was not approved', text: text(data.reason) };
  }
  if (event.type === 'STAGE') {
    const why = data.automatic ? joined(`Order ${text(data.order)} was made`, text(data.missing) && `Without ${text(data.missing)}`) : data.approved ? 'Approved' : '';
    const reason = doc?.lostReasons.find((one) => one.key === data.lostReason)?.name ?? '';
    return { icon: 'status', title: `Moved to ${event.stageName}`, text: joined(event.fromStageKey ? `Before: ${stageOf(event.fromStageKey)}` : '', reason, why) };
  }
  if (data.owner !== undefined) return { icon: 'person', title: text(data.owner) ? `Given to ${text(data.owner)}` : 'Left with nobody', text: text(data.ownerFrom) && `Before: ${text(data.ownerFrom)}` };
  if (data.person) return { icon: 'person', title: data.role ? `${text(data.person)}: ${roleText(text(data.role)).toLowerCase()}` : `${text(data.person)} taken off the deal`, text: '' };
  const changes = (data.changes ?? []).map(({ field, from, to }) => {
    const type: FieldType | undefined = field === 'value' ? 'money' : field === 'expectedOn' ? 'date' : undefined;
    return `${capital(DEAL_FIELD[field] ?? field)}: ${valueText(from, type)} → ${valueText(to, type)}`;
  });
  return { icon: 'change', title: 'Deal changed', text: changes.length > 0 ? changes.join('\n') : text(data.fields).split(', ').filter(Boolean).map((key) => DEAL_FIELD[key] ?? key).join(', ') };
}

/** The history of a deal, newest first. The server sends it oldest first. */
export const dealHistory = (events: readonly DealEvent[], deal: Pick<Deal, 'pipelineKey'>, doc: Doc): HistoryItem[] =>
  [...events].reverse().map((event) => ({ id: event.id, ...ofDeal(event, deal, doc), at: event.createdAt, by: event.actor }));
