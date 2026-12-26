import type { HrOwnerAlertKind } from '@prisma/client';
import { hasRealEmail } from '../../common/auth/no-email';
import type { NoticeEmail } from '../../common/mail/design/notice';
import { businessDate } from '../../common/utils/business-date';
import type { StaffStep } from '../employees/hr-history';
import { PAYMENT_ALERT_TITLE, PAYMENT_ROW, paymentSentence, type PaymentStep } from '../payroll/payments/payment-alert-text';

/** One change as the Owner is told of it: who made it, for whom, and when. What was changed stays in the history. */
export type OwnerAlert = {
  kind: HrOwnerAlertKind;
  at: Date;
  actor: { id: string; name: string; email: string };
  /** Null for a salary component that ended for everybody who had it. `before` holds other names and numbers they had lately. */
  employee: { id: string; name: string; code: string; isNew: boolean; before: string[] } | null;
  component: string | null;
  /** Only of the kind STAFF: what was done about who works here. */
  steps?: StaffStep[];
  /** Nothing has changed yet: it waits for the yes of the Owner. */
  asks?: boolean;
  /** Money that the person was given and has not earned yet. The pay is as before. */
  isAdvance?: boolean;
  /** Of the kind PAY: a payroll was approved, and only the Owner decides about the professional tax of the person. */
  taxLeft?: boolean;
  /** Only of the kind PAY: the pay is as before, and this was done about the payment of a salary. */
  payment?: PaymentStep;
};

const NAMES_IN_APP = 3;
/** Mail programs hide the end of a very long email, which this many rows do not reach. */
const ROWS_IN_MAIL = 300;
const LETTERS_IN_NAME = 80;

/** Every sign that looks like a quote, and several of them in a row. */
const QUOTES = /(?:[\p{Quotation_Mark}`´ʺˮ˝״′-‷❛-❞〃]\p{Default_Ignorable_Code_Point}*)+/gu;

/** One line with single quotes only, and without the signs that turn a text around. */
const oneLine = (text: string) => text.replace(/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, ' ').replace(QUOTES, "'").replace(/\s+/g, ' ').trim();

/** The same, and no longer than a name. */
function tidy(text: string): string {
  const letters = [...oneLine(text)];
  return letters.length > LETTERS_IN_NAME ? `${letters.slice(0, LETTERS_IN_NAME - 1).join('')}…` : letters.join('');
}

/** What people typed stands in quotes, apart from our own words. */
const quoted = (...typed: string[]) => `"${typed.map(tidy).filter(Boolean).join(', ')}"`;

/** With the email of the login, which belongs to one person only. */
const who = ({ name, email }: OwnerAlert['actor']) => (email && hasRealEmail(email) ? `${quoted(name)} (${oneLine(email)})` : quoted(name));

const whose = ({ name, code, isNew, before }: NonNullable<OwnerAlert['employee']>) => {
  const notes = [...(isNew ? ['new'] : []), ...(before.length ? [`before: ${before.map((one) => quoted(one)).join(', ')}`] : [])];
  return notes.length ? `${quoted(name, code)} (${notes.join(', ')})` : quoted(name, code);
};

const listed = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0]);

/** Each person once, in the order of the changes. */
const peopleOf = (alerts: OwnerAlert[]) => [...new Map(alerts.flatMap(({ employee }) => (employee ? [[employee.id, employee] as const] : []))).values()];

function namesOf(alerts: OwnerAlert[]): string {
  // Of somebody who is added, "new" says nothing.
  const names = peopleOf(alerts).map((employee) => whose(alerts[0].kind === 'STAFF' ? { ...employee, isNew: false } : employee));
  const more = names.length - NAMES_IN_APP;
  return listed(more > 0 ? [...names.slice(0, NAMES_IN_APP), more === 1 ? '1 more person' : `${more} more people`] : names);
}

/** The page where the Owner says yes or no. */
const DECIDE = '/hr/payroll/changes';

/** The page that shows these changes: one person's history, or everybody's of those days. */
function linkTo(alerts: OwnerAlert[], timeZone: string): string {
  const people = peopleOf(alerts);
  if (people.length === 1 && alerts.every(({ employee }) => employee)) return `/hr/employees/${people[0].id}?tab=${alerts.every(({ taxLeft }) => taxLeft) ? 'salary' : 'history'}`;
  const days = alerts.map(({ at }) => businessDate(at, timeZone).toISOString().slice(0, 10)).sort();
  return `/hr/history?from=${days[0]}&to=${days[days.length - 1]}`;
}

/** How a step reads in a sentence, before the names. */
const STAFF_SENTENCE: Record<StaffStep, string> = {
  ADDED: 'added',
  LEAVES: 'entered the last day of',
  STAYS: 'took back the last day of',
  BACK: 'brought back',
  JOINING_DAY: 'changed the joining day of',
};
const STAFF_ROW: Record<StaffStep, string> = {
  ADDED: 'added', LEAVES: 'last day entered', STAYS: 'last day taken back', BACK: 'back at work', JOINING_DAY: 'joining day changed',
};
const STAFF_STEPS = Object.keys(STAFF_SENTENCE) as StaffStep[];
const stepsOf = (alerts: OwnerAlert[]) => STAFF_STEPS.filter((step) => alerts.some(({ steps }) => steps?.includes(step)));

const TAX_LEFT = {
  title: 'Professional tax is left to you',
  paragraphs: ['Somebody else approved a payroll, and only you decide about the professional tax of somebody in it.', 'To keep it private, this email has no amounts. You see it on the page of the employee, under Salary.'],
};

/** What the Owner reads in the app about changes of one kind that one person made, or asks for. */
export function describeInApp(alerts: OwnerAlert[], timeZone: string): { title: string; message: string; link: string } {
  const [{ kind, actor, asks, taxLeft, payment }] = alerts;
  if (asks && kind === 'BANK') return { title: 'A bank account waits for your yes', message: `${who(actor)} wants to change the bank details of ${namesOf(alerts)}. The old ones count until you say yes.`, link: DECIDE };
  if (asks) return { title: 'A change of pay waits for your yes', message: `${who(actor)} wants to change the pay of ${namesOf(alerts)}. The old pay counts until you say yes.`, link: DECIDE };
  const link = linkTo(alerts, timeZone);
  if (taxLeft) return { title: TAX_LEFT.title, message: `${who(actor)} approved a payroll. Only you decide about the professional tax of ${namesOf(alerts)}.`, link };
  if (payment) return { title: PAYMENT_ALERT_TITLE, message: paymentSentence(payment, who(actor), namesOf(alerts)), link };
  if (kind === 'BANK') return { title: 'Bank details changed', message: `${who(actor)} changed the bank details of ${namesOf(alerts)}.`, link };
  if (kind === 'STAFF') {
    const done = stepsOf(alerts).map((step) => `${STAFF_SENTENCE[step]} ${namesOf(alerts.filter(({ steps }) => steps?.includes(step)))}`);
    // Names have commas and "and" of their own, so each step is a sentence.
    return { title: 'Staff changed', message: done.map((what) => `${who(actor)} ${what}.`).join(' '), link };
  }
  if (alerts.every(({ isAdvance }) => isAdvance)) return { title: 'An advance was given', message: `${who(actor)} entered an advance for ${namesOf(alerts)}.`, link };
  const ended = [...new Set(alerts.flatMap(({ employee, component }) => (employee ? [] : quoted(component ?? ''))))];
  const steps = [
    ...(alerts.some(({ employee }) => employee) ? [`changed the pay of ${namesOf(alerts)}`] : []),
    ...(ended.length ? [`ended the salary component${ended.length > 1 ? 's' : ''} ${listed(ended)} for everybody`] : []),
  ];
  return { title: 'Pay changed', message: `${who(actor)} ${listed(steps)}.`, link };
}

/** "24 Dec 2026, 5:14 pm IST", on the clocks of the company. */
const when = (at: Date, timeZone: string) =>
  at.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone, timeZoneName: 'short' });

/** One row for all that one person changed for one other, and one for all that waits. People come first, so that nothing else pushes them out. */
function mailRows(alerts: OwnerAlert[], timeZone: string): string[] {
  const groups = new Map<string, OwnerAlert[]>();
  for (const alert of [...alerts.filter(({ employee }) => employee), ...alerts.filter(({ employee }) => !employee)]) {
    const key = JSON.stringify([alert.actor.id, alert.employee?.id ?? null, alert.employee ? null : alert.component, !!alert.asks, !!alert.isAdvance, !!alert.taxLeft, alert.payment ?? null]);
    groups.set(key, [...(groups.get(key) ?? []), alert]);
  }
  return [...groups.values()].map((group) => {
    const { actor, at, component } = group[group.length - 1];
    const [person] = peopleOf(group);
    if (group[0].kind === 'STAFF') return `${whose({ ...person, isNew: false })}: ${listed(stepsOf(group).map((step) => STAFF_ROW[step]))} by ${who(actor)}, ${group.length > 1 ? 'last on ' : ''}${when(at, timeZone)}`;
    const last = `${group.length > 1 ? 'last on ' : ''}${when(at, timeZone)}`;
    if (group[0].asks) return `${whose(person)}: waits for your yes, asked ${group.length > 1 ? `${group.length} times ` : ''}by ${who(actor)}, ${last}`;
    if (group[0].isAdvance) return `${whose(person)}: ${group.length > 1 ? `${group.length} advances` : 'an advance'} entered by ${who(actor)}, ${last}`;
    if (group[0].taxLeft) return `${whose(person)}: professional tax is left to you, payroll approved by ${who(actor)}, ${last}`;
    const about = person ? `${whose(person)}: ${group[0].payment ? PAYMENT_ROW[group[0].payment] : 'changed'}` : `Salary component ${quoted(component ?? '')}, for everybody: ended`;
    return group.length === 1
      ? `${about} by ${who(actor)}, ${when(at, timeZone)}`
      : `${about} ${group.length} times by ${who(actor)}, last on ${when(at, timeZone)}`;
  });
}

const MAIL: Record<HrOwnerAlertKind, { title: string; paragraphs: string[] }> = {
  BANK: {
    title: 'Bank details of staff were changed',
    paragraphs: [
      'Somebody else changed bank details that salaries are paid to.',
      'To keep it private, this email has no account numbers. You see the bank details on the page of the employee, under Bank and pay.',
    ],
  },
  PAY: {
    title: 'Pay of staff was changed',
    paragraphs: ['Somebody else changed what staff are paid.', 'To keep it private, this email has no amounts. You see what was changed in the change history.'],
  },
  STAFF: {
    title: 'Staff were added, or leave or come back',
    paragraphs: ['Somebody else changed who works for you, or from when to when. This changes who is paid, and for which days.', 'To keep it private, this email has no days and no reasons. You see them in the change history.'],
  },
};

const ASKS: Record<'BANK' | 'PAY', { title: string; paragraphs: string[] }> = {
  BANK: {
    title: 'Bank details wait for your yes',
    paragraphs: ['Somebody wants to change bank details that salaries are paid to. Nothing has changed yet.', 'To keep it private, this email has no account numbers. You see what waits on the website, and say yes or no there.'],
  },
  PAY: {
    title: 'Changes of pay wait for your yes',
    paragraphs: ['Somebody wants to change what staff are paid. Nothing has changed yet.', 'To keep it private, this email has no amounts. You see what waits on the website, and say yes or no there.'],
  },
};

/** The email about changes of one kind, oldest first. No name in the subject, and no amount or number anywhere. */
export function describeInMail(alerts: OwnerAlert[], { companyName, timeZone, origin }: { companyName: string; timeZone: string; origin: string }): NoticeEmail {
  const [{ kind }] = alerts;
  // Staff never waits for a yes.
  const onlyAsks = kind !== 'STAFF' && alerts.every(({ asks }) => asks);
  const onlyTax = alerts.every(({ taxLeft }) => taxLeft);
  const { title, paragraphs: [what, ...rest] } = onlyAsks ? ASKS[kind] : onlyTax ? TAX_LEFT : MAIL[kind];
  const paragraphs = [alerts.some(({ isAdvance }) => isAdvance) ? 'Somebody else changed what staff are paid, or gave an advance.' : what, ...rest];
  const company = quoted(companyName);
  const rows = mailRows(alerts, timeZone);
  const more = rows.length - ROWS_IN_MAIL;
  return {
    kind: 'account',
    subject: `${title} – ${company}`,
    title,
    subtitle: company,
    greetingName: null,
    paragraphs: !onlyAsks && alerts.some(({ asks }) => asks) ? [...paragraphs, 'What waits for your yes has changed nothing yet.'] : paragraphs,
    list: more > 0 ? [...rows.slice(0, ROWS_IN_MAIL), `And ${more} more ${onlyAsks ? 'on the website' : 'in the change history'}`] : rows,
    // The link opens the company that is open on the website, and "nothing changed" there would look like an all-clear.
    note: `If you have several companies, switch to ${company} on the website first.`,
    button: onlyAsks ? { label: 'Open what waits', url: `${origin}${DECIDE}` } : { label: onlyTax && peopleOf(alerts).length === 1 ? 'Open the salary' : 'Open the change history', url: `${origin}${linkTo(alerts, timeZone)}` },
    callout: { tone: 'warning', text: `If you did not expect this, ask before you ${onlyAsks ? 'say yes' : 'pay'}.` },
  };
}
