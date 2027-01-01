import type { TicketKind } from './care/hooks';
import type { FieldType, AiSignal, CallOutcome, Lead, LeadMark, Permission, Priority, Setup, SetupDocument, StatusKind, Temperature, VerifyState } from './types';

export const TEMPERATURES: { value: Temperature; label: string }[] = [{ value: 'HOT', label: 'Hot' }, { value: 'WARM', label: 'Warm' }, { value: 'COLD', label: 'Cold' }];
export const temperatureName = (value: Temperature) => TEMPERATURES.find((one) => one.value === value)!.label;
export const PRIORITIES: { value: Priority; label: string }[] = [{ value: 'URGENT', label: 'Urgent' }, { value: 'HIGH', label: 'High' }, { value: 'NORMAL', label: 'Normal' }, { value: 'LOW', label: 'Low' }];
export const TICKET_KINDS: { value: TicketKind; label: string }[] = [{ value: 'COMPLAINT', label: 'Complaint' }, { value: 'QUESTION', label: 'Question' }, { value: 'REPAIR', label: 'Repair' }, { value: 'RETURN', label: 'Return or exchange' }, { value: 'DELIVERY', label: 'Delivery' }, { value: 'OTHER', label: 'Something else' }];
/** Where a chat is held. */
export const CHANNEL_NAME = { WHATSAPP: 'WhatsApp', EMAIL: 'Email', WEBSITE: 'Website' } as const;
export const MARKS: Record<LeadMark, string> = { COMPANY: 'Company details do not fit', MISTAKE: 'Looks like a mistake', JUNK: 'Looks like junk' };
/** A doubtful lead that nobody has settled by a call yet. */
export const toVerify = (state: VerifyState | null | undefined) => state === 'PENDING' || state === 'NO_ANSWER' || state === 'TRY_AGAIN';
/** What the AI can see in an enquiry, as the server names it (crm-setup.schema.ts). */
export const AI_SIGNALS: Record<AiSignal, string> = {
  saidNeed: 'Said what they need',
  saidBudget: 'Named a budget',
  saidWhen: 'Said when they need it',
  soon: 'Needs it within a month',
  business: 'Buys for a business',
  askedPrice: 'Asked the price',
  onlyLooking: 'Is only looking around',
};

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
export function ownFields(document: SetupDocument | undefined): { key: string; label: string; type: FieldType; choices: string[] }[] {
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
