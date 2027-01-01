import { formatMoney } from '@/lib/format';
import type { CallOutcome, Deal, FieldType, Lead, Named, Setup, SetupStage, StatusKind, TaskRepeat } from '@/lib/crm/types';
import { plainDayText } from '@/lib/crm/when';

/** The words of the CRM, the same as on the website (features/crm/words.ts). */

export const OUTCOMES: readonly { value: CallOutcome; label: string }[] = [
  { value: 'INTERESTED', label: 'Interested' },
  { value: 'WANTS_PRICE', label: 'Wants a price' },
  { value: 'CALL_BACK', label: 'Call back later' },
  { value: 'NO_ANSWER', label: 'No answer' },
  { value: 'NOT_INTERESTED', label: 'Not interested' },
  { value: 'WRONG_NUMBER', label: 'Wrong number' },
];
/** After these there is nobody to get back to. */
const NOTHING_COMES_NEXT: readonly CallOutcome[] = ['NOT_INTERESTED', 'WRONG_NUMBER'];
export const comesNext = (outcome: CallOutcome | null): boolean => outcome === null || !NOTHING_COMES_NEXT.includes(outcome);

export const REPEAT: Record<TaskRepeat, string> = { NONE: 'Once', DAILY: 'Every day', WEEKLY: 'Every week', MONTHLY: 'Every month' };

type Doc = Setup['document'] | undefined;
const nameIn = (list: readonly { key: string; name: string }[] | undefined, key: string | null) => list?.find((one) => one.key === key)?.name ?? key ?? '';
export const statusName = (doc: Doc, key: string | null) => nameIn(doc?.statuses, key);
export const sourceName = (doc: Doc, key: string | null) => nameIn(doc?.sources, key);
export const isOpen = (kind: StatusKind) => kind !== 'CLOSED' && kind !== 'CONVERTED';
export const statusTone = (kind: StatusKind) => (({ NEW: 'info', WORKING: 'warning', QUALIFIED: 'primary', CONVERTED: 'success', CLOSED: 'default' }) as const)[kind];

/** What a person can put a lead to, those that close it last. A customer is made with "Make a customer", not by choosing the status. */
export const choosableStatuses = (doc: Doc, now: string) =>
  (doc?.statuses ?? []).filter((one) => one.active && one.key !== now && one.kind !== 'CONVERTED').sort((a, b) => Number(a.kind === 'CLOSED') - Number(b.kind === 'CLOSED'));

/** The import names its own source; nobody types an Excel file in. */
export const sourcesByHand = (doc: Doc) => (doc?.sources ?? []).filter((one) => one.active && one.key !== 'excel_import');

export const stagesOf = (doc: Doc, pipelineKey: string): SetupStage[] => doc?.pipelines.find((one) => one.key === pipelineKey)?.stages ?? [];
export const stageName = (doc: Doc, deal: Pick<Deal, 'pipelineKey'>, key: string | null) => nameIn(stagesOf(doc, deal.pipelineKey), key);
export const stageTone = (kind: Deal['stageKind']) => (({ OPEN: 'info', WON: 'success', LOST: 'default' }) as const)[kind];

/** What a deal is worth. The CRM keeps rupees. */
export const money = (value: string | number | null): string => (value === null || value === '' ? '' : formatMoney(value, 'INR'));

/** The number and name are kept together: "Sri Traders, Salem". */
export const companyLine = (lead: Pick<Lead, 'organisation' | 'city'>) => [lead.organisation, lead.city].filter(Boolean).join(', ');

/** The shop that a row of a list names. The lists of the CRM show every shop, whichever one the person works in now. Empty for who has only one. `shops`: theirs. */
export const shopOfRow = (shops: readonly Named[], shop: Named | null): string => (shops.length > 1 ? (shop?.name ?? 'No shop yet') : '');

/** For a `tel:` link: digits and a plus only. */
export const telLink = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;
/** Whether the phone can dial it: a number somebody typed as text may have no digits. */
export const canDial = (phone: string | null | undefined): phone is string => !!phone && phone.replace(/\D/g, '').length >= 5;

const BUILTIN_QUESTIONS: readonly string[] = ['need', 'budget', 'needed_by'];

export function answerText(value: unknown, type: FieldType = 'text'): string {
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  if (value === null || value === undefined || value === '') return '';
  if (type === 'money') return money(String(value));
  return type === 'date' ? plainDayText(String(value)) : String(value);
}

export type Fact = { label: string; value: string };
/**
 * What is known about a lead, only what has a value. A field that is hidden from this person is not in the setup they get nor
 * in the answer, so neither it nor its name is ever here, and nothing says that something is missing.
 */
export function leadFacts(lead: Lead & { refs?: Record<string, { name: string }> }, doc: Doc): Fact[] {
  const own = doc
    ? [
        ...doc.questions.filter((one) => !BUILTIN_QUESTIONS.includes(one.key) && !doc.fields.some((field) => field.active && field.key === one.key)).map(({ key, label }) => ({ key, label, type: 'text' as FieldType })),
        ...doc.fields.filter((one) => one.active),
      ]
    : [];
  const rows: [string, string | null | undefined][] = [
    ['Email', lead.email],
    ['Company', lead.organisation],
    ['GSTIN', lead.gstin],
    ['City', lead.city],
    ['Product group', lead.productGroup],
    ['Quantity', lead.quantity],
    ['Budget', money(lead.budget)],
    ['Needed by', lead.neededBy ? plainDayText(lead.neededBy) : ''],
    ...own.map(({ key, label, type }): [string, string] => [label, lead.refs?.[key]?.name ?? answerText(lead.answers[key], type)]),
    ['Came from', sourceName(doc, lead.sourceKey)],
    ['Shop', lead.shop?.name],
    ['Closed because', lead.closedReason],
  ];
  return rows.flatMap(([label, value]) => (value ? [{ label, value }] : []));
}
