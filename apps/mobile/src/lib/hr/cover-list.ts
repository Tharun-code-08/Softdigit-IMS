import { describeError } from '@/lib/errors';
import { COVER_WORDS } from '@/lib/hr/cover-form';
import { formatMonth } from '@/lib/hr/dates';
import type { AcceptedPerson, CoversAccepted } from '@/lib/hr/employee-pay-types';
import type { Covers, CoverPerson, OpenCover, PaySetup } from '@/lib/hr/pay-types';
import { people as countedPeople, rupees } from '@/lib/hr/payroll-format';
import { personLabel } from '@/lib/hr/people';
import { capital, ESI_NOT_TOLD, esiText, halfYearOf, openText, pfText } from '@/lib/hr/salary-text';
import { mayBeSaved, STILL_SENDING } from '@/lib/hr/save-problem';

/** PF, ESI and professional tax of everybody, and accepting what is proposed for many at once. The website's salary/CoversPage. */

export const COVERS_WORDS = {
  about: 'Who is in PF and in ESI, and whose professional tax has to be decided.',
  notRegistered: 'Not registered for PF or ESI',
  notRegisteredMore: 'Once the company is registered, you see here who is in. Enter it on Pay setup.',
  monthHelp: 'The first month of the new payroll. You decide for it, and it holds from then on.',
  monthShown: 'PF is shown for this month.',
  decided: 'Everything is decided',
  decidedMore: 'Nobody waits for a decision about PF, ESI or professional tax.',
  nobody: 'Nobody to show',
  ownerOnly: 'Only the Owner decides this.',
  canChange: 'You can still change each of them on the page Salary of the person.',
  notAll: 'Not everybody was saved',
  seeList: 'The list shows who is still open.',
};
/** The website has no words for a lost answer. */
const LOST = { title: 'No answer came back', text: 'So nobody knows yet who was saved.' };
const NOTHING = COVER_WORDS.nothingOpen.replace('.', '');
const NOT_YET = COVER_WORDS.notDecided.replace('.', '');

/** `now`: what holds, or that nothing does, and '' where only the question is told. `open`: what has to be decided first, and why. */
export type CoverPart = { scheme: string; now: string; open: { title: string; why: string } | null };

/** What the page shows about each person: only what the company is registered for, and professional tax only for the Owner and HR. */
export type CoverColumns = { pf: boolean; esi: boolean; tax: boolean; tellsEsi: boolean };
export const coverColumns = ({ pfRegistered, esiRegistered }: Pick<PaySetup, 'pfRegistered' | 'esiRegistered'>, { tellsEsi, people }: Covers): CoverColumns =>
  ({ pf: pfRegistered === true, esi: esiRegistered === true, tax: tellsEsi && people.some(({ tax }) => tax !== undefined), tellsEsi });

function taxPart(tax: CoverPerson['tax']): CoverPart {
  const scheme = 'Professional tax';
  if (!tax) return { scheme, now: NOTHING, open: null };
  const { halfYear, asksOwner, amount, why, notBefore } = tax;
  return { scheme, now: '', open: { title: `${halfYearOf(halfYear)}${asksOwner ? '' : `: ${amount === null ? 'please decide' : rupees(amount)}`}`, why: `${why}${notBefore ? ` Moved to ${formatMonth(notBefore)}.` : ''}` } };
}
export function coverParts({ pf, esi, tax }: CoverPerson, columns: CoverColumns): CoverPart[] {
  // Proposals are told to the same people as ESI: for them there is nothing to decide without one.
  const partOf = <Kind>(scheme: string, now: string | null, open: OpenCover<Kind> | null, textOf: (proposal: { cover: Kind; until: string | null }) => string): CoverPart =>
    ({ scheme, now: now ? capital(now) : columns.tellsEsi && !open ? NOTHING : NOT_YET, open: open && { title: openText(open, textOf), why: open.why } });
  return [
    ...(columns.pf && pf ? [partOf('PF', pf.now && pfText({ cover: pf.now }), pf.open, pfText)] : []),
    ...(columns.esi && !columns.tellsEsi ? [{ scheme: 'ESI', now: ESI_NOT_TOLD, open: null }] : []),
    ...(columns.esi && columns.tellsEsi && esi ? [partOf('ESI', esi.now && esiText({ cover: esi.now, until: esi.until }), esi.open, esiText)] : []),
    ...(columns.tax ? [taxPart(tax)] : []),
  ];
}
/** One line for each part that somebody has to decide about, or else for what holds. */
export function coverSummary(parts: readonly CoverPart[]): string {
  const open = parts.filter((part) => part.open);
  return (open.length > 0 ? open : parts).map(({ scheme, now, open: asked }) => `${scheme}: ${asked ? asked.title : now}`).join('\n');
}

/** "₹18,720 for 208 hours, ₹18,720 counts" */
export const fullMonthText = ({ pay, wages, hours }: Pick<CoverPerson, 'pay' | 'wages' | 'hours'>): string =>
  pay === null ? '—' : `${rupees(pay)}${hours !== null ? ` for ${hours} hours` : ''}${wages !== null ? `, ${rupees(wages)} counts` : ''}`;

/** What whoever decides has to do on another page, where nothing can be accepted. `link`: where something else is missing first. */
export function toChoose({ mayDecide, pf, esi, tax }: CoverPerson): { onSalary: boolean; link: string | null } {
  if (!mayDecide) return { onSalary: false, link: null };
  const asksTax = !!tax && tax.amount === null && !tax.asksOwner;
  const link = asksTax ? tax.link : null;
  return { onSalary: [pf?.open, esi?.open].some((open) => open && !open.cover) || (asksTax && link === null), link };
}
export const isForOwner = ({ mayDecide, pf, esi, tax }: CoverPerson, isOwn: boolean): boolean => !mayDecide && isOwn && !!(pf?.open || esi?.open || tax);

/** Those for whom something is proposed that this person may accept. */
export const proposedFor = (people: readonly CoverPerson[]): CoverPerson[] =>
  people.filter(({ mayDecide, pf, esi, tax }) => mayDecide && (!!pf?.open?.cover || !!esi?.open?.cover || typeof tax?.amount === 'number'));
/** Exactly what was shown goes back. `month`: the one that the list is about before the start, or ''. */
export const acceptedOf = ({ employee, version, pf, esi, tax }: CoverPerson, month: string): AcceptedPerson => ({
  employeeId: employee.id, version,
  pf: pf?.open?.cover ? { month: pf.open.month, cover: pf.open.cover } : null,
  esi: esi?.open?.cover ? { month: esi.open.month, cover: esi.open.cover, until: esi.open.until } : null,
  ...(typeof tax?.amount === 'number' ? { tax: { halfYear: tax.halfYear, amount: tax.amount, ...(month ? { month } : {}) } } : {}),
});

/** "PF: 45 in, 3 out." Nothing without a proposal. */
function inAndOut(scheme: string, proposals: readonly ({ cover: string } | null)[]): string {
  const covers = proposals.flatMap((proposal) => proposal?.cover ?? []);
  const out = covers.filter((cover) => cover === 'OUT').length;
  return covers.length > 0 ? `${scheme}: ${covers.length - out} in, ${out} out.` : '';
}
export function acceptedText(accepted: readonly AcceptedPerson[]): string {
  const taxes = accepted.filter(({ tax }) => tax).length;
  return [inAndOut('PF', accepted.map(({ pf }) => pf)), inAndOut('ESI', accepted.map(({ esi }) => esi)), taxes > 0 ? `Professional tax: ${countedPeople(taxes)}.` : ''].filter(Boolean).join(' ');
}
/** Of one person, what is accepted for them. */
export const acceptedLines = ({ pf, esi, tax }: CoverPerson): string[] => [
  ...(pf?.open?.cover ? [`PF. ${openText(pf.open, pfText)}`] : []),
  ...(esi?.open?.cover ? [`ESI. ${openText(esi.open, esiText)}`] : []),
  ...(typeof tax?.amount === 'number' ? [`Professional tax. ${halfYearOf(tax.halfYear)}: ${rupees(tax.amount)}`] : []),
];

/** The server takes so many people at once. */
export const AT_ONCE = 200;
/** `failure`: what stopped it after something was saved, or may have been. `isLost`: no answer came, so nobody knows. */
export type AcceptEnd = CoversAccepted & { failure: string; isLost: boolean };
/**
 * One step after the other. Null: nothing was sent. It throws only when surely nobody was saved, so that the same can be sent again. After a
 * lost answer it never is: those who were saved would come back as changed by somebody else, so the list has to be read first.
 */
export async function acceptInSteps(people: readonly AcceptedPerson[], send: (some: readonly AcceptedPerson[]) => Promise<CoversAccepted | null>): Promise<AcceptEnd | null> {
  const end: AcceptEnd = { saved: 0, left: [], failure: '', isLost: false };
  for (let from = 0; from < people.length; from += AT_ONCE) {
    try {
      const answer = await send(people.slice(from, from + AT_ONCE));
      if (!answer) return from === 0 ? null : { ...end, failure: STILL_SENDING };
      end.saved += answer.saved;
      end.left.push(...answer.left);
    } catch (error) {
      const isLost = mayBeSaved(error);
      if (from === 0 && !isLost) throw error;
      return { ...end, isLost, failure: isLost ? LOST.text : describeError(error).message };
    }
  }
  return end;
}

/** Who was left out, and why. Null: everybody was saved. `people`: those who were asked for. */
export function leftOutText({ left, failure, isLost }: AcceptEnd, people: readonly CoverPerson[]): { title: string; lines: string[] } | null {
  if (left.length === 0 && !failure) return null;
  const nameOf = (id: string) => {
    const person = people.find(({ employee }) => employee.id === id)?.employee;
    return person ? personLabel(person) : '';
  };
  return {
    title: isLost ? LOST.title : failure ? COVERS_WORDS.notAll : `Not saved for ${countedPeople(left.length)}`,
    lines: [...(failure ? [`${failure} ${COVERS_WORDS.seeList}`] : []), ...left.map(({ employeeId, text }) => `${nameOf(employeeId)}: ${text}`)],
  };
}
