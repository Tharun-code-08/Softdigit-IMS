import type { CheckAnswer, Lead } from '@/lib/crm/types';
import { planProblem, toMoment, type DayTime } from '@/lib/crm/when';
import { isSame } from '@/lib/kit/form-values';

/** Adding a lead by hand: what is typed, what is wrong with it, and what is sent. The website's AddLeadSheet. */

export const CONSENT = [
  { channel: 'PHONE', purpose: 'ENQUIRY', label: 'Calls about this enquiry' },
  { channel: 'WHATSAPP', purpose: 'ENQUIRY', label: 'WhatsApp about this enquiry' },
  { channel: 'WHATSAPP', purpose: 'PROMOTION', label: 'Offers on WhatsApp' },
] as const;

export type TypedLead = {
  phone: string;
  name: string;
  need: string;
  sourceKey: string;
  organisation: string;
  email: string;
  city: string;
  budget: string;
  agreed: boolean[];
  followUp: DayTime;
};
export const emptyLead = (followUp: DayTime): TypedLead => ({ phone: '', name: '', need: '', sourceKey: '', organisation: '', email: '', city: '', budget: '', agreed: CONSENT.map(() => false), followUp });

/** Whether leaving would lose something: not while there is only what the form has suggested itself. */
export const isLeadTyped = (typed: TypedLead, start: TypedLead): boolean => (Object.keys(start) as (keyof TypedLead)[]).some((name) => !isSame(typed[name], start[name]));

/** An amount as it is typed, "1,20,000" or "₹ 1200.50". Null when it is no amount, undefined when nothing was typed. */
export function amountOf(typed: string): number | null | undefined {
  const text = typed.replace(/[₹,\s]/g, '');
  if (!text) return undefined;
  return /^\d{1,13}(\.\d{1,2})?$/.test(text) ? Number(text) : null;
}

const looksLikeEmail = (text: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);
export type LeadProblems = Partial<Record<'name' | 'sourceKey' | 'shop' | 'email' | 'budget' | 'followUp', string>>;

export function leadProblems(typed: TypedLead, { shopId, mayBeWithoutShop, now }: { shopId: string; mayBeWithoutShop: boolean; now?: Date }): LeadProblems {
  const plan = planProblem(typed.followUp, { now });
  return {
    ...(typed.name.trim() ? {} : { name: 'Type the name' }),
    ...(typed.sourceKey ? {} : { sourceKey: 'Choose where they came from' }),
    ...(shopId || mayBeWithoutShop ? {} : { shop: 'Choose a shop' }),
    ...(!typed.email.trim() || looksLikeEmail(typed.email.trim()) ? {} : { email: 'Check the email address' }),
    ...(amountOf(typed.budget) === null ? { budget: 'Type the budget as a number' } : {}),
    ...(plan ? { followUp: plan } : {}),
  };
}

/** What is sent. The budget only when one was typed: who may not see it is refused even an empty one. */
export function leadBody(typed: TypedLead, shopId: string): Record<string, unknown> {
  const text = (value: string) => value.trim() || undefined;
  return {
    name: typed.name.trim(),
    phone: text(typed.phone),
    email: text(typed.email),
    organisation: text(typed.organisation),
    city: text(typed.city),
    need: text(typed.need),
    budget: amountOf(typed.budget) ?? undefined,
    sourceKey: typed.sourceKey,
    shopId: shopId || null,
    // In the company list nobody can own it yet.
    owner: shopId ? 'me' : 'rule',
    agreed: CONSENT.filter((_, at) => typed.agreed[at]).map(({ channel, purpose }) => ({ channel, purpose })),
    followUpAt: toMoment(typed.followUp) ?? undefined,
  };
}

/** What is asked about while the number is typed, or null while it is too short to belong to anybody. */
export function checkOf(typed: Pick<TypedLead, 'phone' | 'email'>): { phone?: string; email?: string } | null {
  const phone = typed.phone.replace(/\D/g, '').length >= 10 ? typed.phone.trim() : '';
  const email = looksLikeEmail(typed.email.trim()) ? typed.email.trim() : '';
  return phone || email ? { ...(phone ? { phone } : {}), ...(email ? { email } : {}) } : null;
}

export type Known = { tone: 'warning' | 'info'; title: string; text: string; lead?: Pick<Lead, 'id' | 'name'> };
/** Who the number belongs to: an open lead, a colleague's lead, or somebody another shop knows. Nothing of a lead this person may not see. */
export function knownPerson(answer: CheckAnswer): Known[] {
  const [lead] = answer.leads;
  return [
    ...(lead ? [{ tone: 'warning' as const, title: `${lead.name} already has an open lead`, text: [lead.need, `Owner: ${lead.owner?.name ?? 'nobody yet'}`].filter(Boolean).join('. '), lead: { id: lead.id, name: lead.name } }] : []),
    ...(answer.colleague ? [{ tone: 'warning' as const, title: 'A colleague already works with this person', text: 'There is an open lead that you cannot see. Ask your manager, or save this as a new enquiry.' }] : []),
    ...(answer.knownElsewhere ? [{ tone: 'info' as const, title: 'Already known in the company', text: 'Another shop has a contact with this number. You can add your lead. Their details stay with that shop.' }] : []),
  ];
}

/** The line below the number. */
export function checkHint({ asked, checking, failed, answer }: { asked: boolean; checking: boolean; failed: boolean; answer: CheckAnswer | undefined }): string {
  if (!asked) return 'Checked while you type.';
  if (failed) return 'Could not check this number now. You can still save.';
  if (!answer) return checking ? 'Checking…' : 'Checked while you type.';
  if (!answer.valid) return 'This is not a mobile number, so it cannot be checked. It is saved as you typed it.';
  return knownPerson(answer).length > 0 ? 'Somebody has this number already.' : 'Not known yet.';
}
