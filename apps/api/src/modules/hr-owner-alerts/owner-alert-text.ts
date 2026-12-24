import type { HrOwnerAlertKind } from '@prisma/client';
import { hasRealEmail } from '../../common/auth/no-email';
import type { NoticeEmail } from '../../common/mail/design/notice';
import { businessDate } from '../../common/utils/business-date';

/** One change as the Owner is told of it: who made it, for whom, and when. What was changed stays in the history. */
export type OwnerAlert = {
  kind: HrOwnerAlertKind;
  at: Date;
  actor: { id: string; name: string; email: string };
  /** Null for a salary component that ended for everybody who had it. `before` holds other names and numbers they had lately. */
  employee: { id: string; name: string; code: string; isNew: boolean; before: string[] } | null;
  component: string | null;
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
  const names = peopleOf(alerts).map(whose);
  const more = names.length - NAMES_IN_APP;
  return listed(more > 0 ? [...names.slice(0, NAMES_IN_APP), more === 1 ? '1 more person' : `${more} more people`] : names);
}

/** The page that shows these changes: one person's history, or everybody's of those days. */
function linkTo(alerts: OwnerAlert[], timeZone: string): string {
  const people = peopleOf(alerts);
  if (people.length === 1 && alerts.every(({ employee }) => employee)) return `/hr/employees/${people[0].id}?tab=history`;
  const days = alerts.map(({ at }) => businessDate(at, timeZone).toISOString().slice(0, 10)).sort();
  return `/hr/history?from=${days[0]}&to=${days[days.length - 1]}`;
}

/** What the Owner reads in the app about changes of one kind that one person made. */
export function describeInApp(alerts: OwnerAlert[], timeZone: string): { title: string; message: string; link: string } {
  const [{ kind, actor }] = alerts;
  const link = linkTo(alerts, timeZone);
  if (kind === 'BANK') return { title: 'Bank details changed', message: `${who(actor)} changed the bank details of ${namesOf(alerts)}.`, link };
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

/** One row for all that one person changed for one other. People come first, so that nothing else pushes them out. */
function mailRows(alerts: OwnerAlert[], timeZone: string): string[] {
  const groups = new Map<string, OwnerAlert[]>();
  for (const alert of [...alerts.filter(({ employee }) => employee), ...alerts.filter(({ employee }) => !employee)]) {
    const key = JSON.stringify([alert.actor.id, alert.employee?.id ?? null, alert.employee ? null : alert.component]);
    groups.set(key, [...(groups.get(key) ?? []), alert]);
  }
  return [...groups.values()].map((group) => {
    const { actor, at, component } = group[group.length - 1];
    const [person] = peopleOf(group);
    const about = person ? `${whose(person)}: changed` : `Salary component ${quoted(component ?? '')}, for everybody: ended`;
    return group.length === 1
      ? `${about} by ${who(actor)}, ${when(at, timeZone)}`
      : `${about} ${group.length} times by ${who(actor)}, last on ${when(at, timeZone)}`;
  });
}

/** The email about changes of one kind, oldest first. No name in the subject, and no amount or number anywhere. */
export function describeInMail(alerts: OwnerAlert[], { companyName, timeZone, origin }: { companyName: string; timeZone: string; origin: string }): NoticeEmail {
  const isBank = alerts[0].kind === 'BANK';
  const title = isBank ? 'Bank details of staff were changed' : 'Pay of staff was changed';
  const company = quoted(companyName);
  const rows = mailRows(alerts, timeZone);
  const more = rows.length - ROWS_IN_MAIL;
  return {
    kind: 'account',
    subject: `${title} – ${company}`,
    title,
    subtitle: company,
    greetingName: null,
    paragraphs: isBank
      ? [
          'Somebody else changed bank details that salaries are paid to.',
          'To keep it private, this email has no account numbers. You see the bank details on the page of the employee, under Bank and pay.',
        ]
      : ['Somebody else changed what staff are paid.', 'To keep it private, this email has no amounts. You see what was changed in the change history.'],
    list: more > 0 ? [...rows.slice(0, ROWS_IN_MAIL), `And ${more} more in the change history`] : rows,
    // The link opens the company that is open on the website, and "nothing changed" there would look like an all-clear.
    note: `If you have several companies, switch to ${company} on the website first.`,
    button: { label: 'Open the change history', url: `${origin}${linkTo(alerts, timeZone)}` },
    callout: { tone: 'warning', text: 'If you did not expect this, ask before you pay.' },
  };
}
