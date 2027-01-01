import { money } from './deals/DealList';
import type { Activity, FieldChange, LeadEvent, Setup, TimelineEntry } from './types';
import { plainDayText, whenText } from './when';
import { OUTCOMES, statusName } from './words';

/** What happened to a quotation, by the state it was told in. */
export const QUOTED: Record<string, (number: string) => string> = {
  SENT: (number) => `Quotation ${number} was sent`,
  ACCEPTED: (number) => `The customer accepted quotation ${number}`,
  USER_REQUESTED: (number) => `The customer asked for a better price on quotation ${number}`,
  REFUSED: (number) => `The customer said no to quotation ${number}`,
  CANCELLED: (number) => `Quotation ${number} was cancelled`,
  CONVERTED: (number) => `Quotation ${number} became an order`,
  EXPIRED: (number) => `Quotation ${number} ran out`,
};

/** What happened to a meeting. */
export const MEETING_NEWS: Record<string, string> = { PLANNED: 'Meeting planned', BOOKED: 'The customer booked a meeting', MOVED: 'Meeting moved', HELD: 'Meeting took place', NO_SHOW: 'Nobody came to the meeting', CANCELLED: 'Meeting cancelled' };

export type HistoryItem = {
  id: string;
  icon: 'call' | 'note' | 'follow-up' | 'person' | 'added' | 'status' | 'customer' | 'quotation' | 'change';
  title: string;
  text: string;
  /** The status that came with it. */
  statusKey: string | null;
  undone: boolean;
  canUndo: boolean;
  at: string;
  by: string | null;
};

const TAKEN_BACK: Record<string, string> = { label: 'Label taken back', points: 'Points taken back', owner: 'Assignment taken back', answers: 'AI answers taken back', task: 'Automatic follow-up taken back' };
const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');
const FIELD: Record<string, string> = { need: 'need', productGroup: 'product group', quantity: 'quantity', budget: 'budget', neededBy: 'needed by', name: 'name', phone: 'phone', email: 'email', city: 'city', organisationId: 'company', organisation: 'company', gstin: 'GSTIN' };

function fieldNames(setup: Setup | undefined, fields: string): string {
  const own = [...(setup?.document.fields ?? []), ...(setup?.document.questions ?? [])];
  return fields.split(', ').map((key) => FIELD[key] ?? own.find((one) => one.key === key)?.label ?? key).join(', ');
}

/** One value of a change, as a person reads it. */
export function valueText(value: FieldChange['to'], type?: string): string {
  if (value === null) return 'empty';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (type === 'money') return money(String(value));
  return type === 'date' ? plainDayText(String(value)) : String(value);
}

function changesText(setup: Setup | undefined, changes: FieldChange[]): string {
  const typeOf = (key: string) => (key === 'budget' ? 'money' : key === 'neededBy' ? 'date' : setup?.document.fields.find((one) => one.key === key)?.type);
  return changes.map(({ field, from, to }) => {
    const name = fieldNames(setup, field);
    return `${name.charAt(0).toUpperCase()}${name.slice(1)}: ${valueText(from, typeOf(field))} → ${valueText(to, typeOf(field))}`;
  }).join('\n');
}

function ofActivity(one: Activity): Pick<HistoryItem, 'icon' | 'title' | 'text'> {
  const said = one.body ?? '';
  if (one.type === 'CALL') {
    if (one.outcome === 'NO_ANSWER') return { icon: 'call', title: 'Call, no answer', text: said };
    if (one.outcome === 'WRONG_NUMBER') return { icon: 'call', title: 'Call, wrong number', text: said };
    const result = OUTCOMES.find((outcome) => outcome.value === one.outcome)?.label;
    return { icon: 'call', title: 'Call answered', text: [result, said].filter(Boolean).join('. ') };
  }
  if (one.type === 'FOLLOW_UP') {
    const planned = one.dueAt ? whenText(one.dueAt) : '';
    return { icon: 'follow-up', title: one.doneAt ? 'Follow-up done' : 'Follow-up planned', text: [planned, said].filter(Boolean).join('. ') };
  }
  return { icon: 'note', title: 'Note', text: said };
}

function ofEvent(one: LeadEvent, setup: Setup | undefined): Pick<HistoryItem, 'icon' | 'title' | 'text'> {
  const data = one.data ?? {};
  // "Rule 2" is the second rule of the CRM settings.
  const rule = one.rule ? `By the shop's ${one.rule.toLowerCase()}` : '';
  switch (one.type) {
    case 'CREATED': return { icon: 'added', title: data.importId ? 'Lead imported' : 'Lead added', text: [text(data.source), text(data.need) && `“${text(data.need)}”`].filter(Boolean).join(': ') };
    case 'ENQUIRED_AGAIN': return { icon: 'added', title: 'Enquired again', text: [text(data.source), text(data.need) && `“${text(data.need)}”`].filter(Boolean).join(': ') };
    case 'OWNER': return { icon: 'person', title: text(data.to) ? `Given to ${text(data.to)}` : 'Put back to the unassigned leads', text: [text(data.from) && `Before: ${text(data.from)}`, rule].filter(Boolean).join('. ') };
    case 'SHOP': return { icon: 'person', title: `Given to the shop ${text(data.to)}`, text: '' };
    case 'STATUS': return { icon: 'status', title: 'Status changed', text: [one.fromStatusKey ? `Before: ${statusName(setup, one.fromStatusKey)}` : '', text(data.reason), one.rule ?? ''].filter(Boolean).join('. ') };
    case 'UNDO': return { icon: 'status', title: TAKEN_BACK[text(data.what)] ?? 'Status taken back', text: '' };
    case 'CHANGED': {
      if (data.label) return { icon: 'change', title: `Label added: ${text(data.label)}`, text: one.rule ?? '' };
      if (data.unlabel) return { icon: 'change', title: `Label taken off: ${text(data.unlabel)}`, text: '' };
      if (data.points !== undefined) return { icon: 'change', title: `Points ${Number(data.points) > 0 ? '+' : ''}${text(data.points)}`, text: one.rule ?? '' };
      return { icon: 'change', title: data.ai ? 'Filled in by the AI' : 'Details changed', text: Array.isArray(data.changes) && data.changes.length > 0 ? changesText(setup, data.changes as FieldChange[]) : fieldNames(setup, text(data.fields)) };
    }
    case 'CONVERTED': return { icon: 'customer', title: 'Made a customer', text: [text(data.customer), text(data.code) && `(${text(data.code)})`].filter(Boolean).join(' ') };
    case 'QUOTATION': return { icon: 'quotation', title: QUOTED[text(data.state)]?.(text(data.number)) ?? `Quotation ${text(data.number)}`, text: '' };
    case 'MEETING': return { icon: 'person', title: `${MEETING_NEWS[text(data.what)] ?? 'Meeting'}: ${text(data.title)}`, text: [text(data.at) && whenText(text(data.at)), text(data.outcome)].filter(Boolean).join('. ') };
    case 'VISIT': return { icon: 'person', title: data.met ? 'Visited them' : 'Visited, and met nobody', text: text(data.outcome) };
    case 'EMAIL': return { icon: 'note', title: 'Email sent', text: text(data.subject) };
    case 'DELETED': return { icon: 'change', title: 'Moved to the Bin', text: one.rule ?? '' };
    case 'RESTORED': return { icon: 'change', title: 'Restored from the Bin', text: one.rule ?? '' };
    case 'LEADS_MERGED': return { icon: 'change', title: data.kept ? 'Another lead was merged into this one' : 'Merged into another lead', text: text(data.need) && `“${text(data.need)}”` };
    case 'MERGED': return { icon: 'person', title: 'Two people merged', text: `${text(data.from)} into ${text(data.into)}` };
    default: return { icon: 'change', title: 'Changed', text: '' };
  }
}

/** What the program did by itself is written within the same moment as what caused it. */
const SAME_MOMENT = 3000;
const causes = (item: HistoryItem) => ['call', 'person', 'customer', 'change'].includes(item.icon);
const apart = (one: HistoryItem, other: HistoryItem) => Math.abs(new Date(one.at).getTime() - new Date(other.at).getTime());

/** The timeline in words, newest first. A status the program set by itself shows on the call, the change or the hand-over that caused it: the one nearest in time. */
export function historyOf(timeline: TimelineEntry[], setup: Setup | undefined): HistoryItem[] {
  const items = timeline.map((one): HistoryItem => {
    const event = one.kind === 'EVENT';
    return { id: one.id, ...(event ? ofEvent(one, setup) : ofActivity(one)), statusKey: event && one.type !== 'CREATED' ? one.toStatusKey : null, undone: event && one.undone, canUndo: one.canUndo === true, at: one.at, by: one.by };
  });
  const byRule = new Set(timeline.flatMap((one) => (one.kind === 'EVENT' && one.type === 'STATUS' && one.rule && !one.undone ? [one.id] : [])));
  const taken = new Set<string>();
  for (const status of items.filter((one) => byRule.has(one.id))) {
    const [cause] = items.filter((one) => causes(one) && one.statusKey === null && apart(one, status) <= SAME_MOMENT).sort((a, b) => apart(a, status) - apart(b, status));
    if (!cause) continue;
    cause.statusKey = status.statusKey;
    taken.add(status.id);
  }
  return items.filter((one) => !taken.has(one.id));
}
