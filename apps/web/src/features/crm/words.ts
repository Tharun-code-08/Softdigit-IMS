import type { CallOutcome, Lead, Permission, Setup, SetupDocument, StatusKind } from './types';

export const OUTCOMES: { value: CallOutcome; label: string }[] = [
  { value: 'INTERESTED', label: 'Interested' },
  { value: 'WANTS_PRICE', label: 'Wants a price' },
  { value: 'CALL_BACK', label: 'Call back later' },
  { value: 'NO_ANSWER', label: 'No answer' },
  { value: 'NOT_INTERESTED', label: 'Not interested' },
  { value: 'WRONG_NUMBER', label: 'Wrong number' },
];

export const permissionText = ({ channel, purpose }: Pick<Permission, 'channel' | 'purpose'>) => {
  // Always with the channel: a yes on one is no yes on another.
  if (purpose === 'PROMOTION') return { PHONE: 'Offers by phone call', WHATSAPP: 'Offers on WhatsApp', EMAIL: 'Offers by email', SMS: 'Offers by SMS', AI_PHONE: 'Offers by automatic call' }[channel] ?? `Offers: ${channel}`;
  const how = { PHONE: 'Calls', WHATSAPP: 'WhatsApp', EMAIL: 'Email', SMS: 'SMS', AI_PHONE: 'Automatic calls' }[channel] ?? channel;
  return purpose === 'SERVICE' ? `${how} updates` : `${how} about this enquiry`;
};

const nameIn = (list: { key: string; name: string }[] | undefined, key: string | null) => list?.find((one) => one.key === key)?.name ?? key ?? '';
export const statusName = (setup: Setup | undefined, key: string | null) => nameIn(setup?.document.statuses, key);
export const sourceName = (setup: Setup | undefined, key: string | null) => nameIn(setup?.document.sources, key);
export const isOpen = (kind: StatusKind) => kind !== 'CLOSED' && kind !== 'CONVERTED';

/** The statuses the program sets by itself, in the order they happen. */
export const PROGRAM_STATUSES: readonly string[] = ['new', 'assigned', 'attempting', 'contacted', 'qualified', 'converted'];
/** Answers that are fields of the lead itself. */
export const BUILTIN_QUESTIONS: readonly string[] = ['need', 'budget', 'needed_by'];

/** The fields and questions a company added: shown and edited with what the lead needs. */
export function ownFields(document: SetupDocument | undefined): { key: string; label: string; type: 'text' | 'number' | 'date' | 'yes_no' | 'choice'; choices: string[] }[] {
  if (!document) return [];
  const questions = document.questions.filter((one) => !BUILTIN_QUESTIONS.includes(one.key)).map(({ key, label }) => ({ key, label, type: 'text' as const, choices: [] }));
  const fields = document.fields.filter((one) => one.active);
  // A field may answer a question: it is asked once, in the field's own way.
  return [...questions.filter((one) => !fields.some((field) => field.key === one.key)), ...fields];
}

export function answerText(value: unknown): string {
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  return value === null || value === undefined ? '' : String(value);
}

/** For a `tel:` link: digits and a plus only. */
export const telLink = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;

export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((word) => word[0] ?? '').join('').toUpperCase() || '?';
export const count = (many: number, one: string, more = `${one}s`) => `${many.toLocaleString('en-IN')} ${many === 1 ? one : more}`;
export const companyLine = (lead: Pick<Lead, 'organisation' | 'city'>) => [lead.organisation, lead.city].filter(Boolean).join(', ');
