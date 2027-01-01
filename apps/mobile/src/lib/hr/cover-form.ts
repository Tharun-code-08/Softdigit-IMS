import type { HrRequest } from '@/lib/hr/answer-request';
import { formatDate, formatMonth } from '@/lib/hr/dates';
import type { AcceptedPerson, CoversAccepted, EmployeePay, PayFacts } from '@/lib/hr/employee-pay-types';
import type { Fact } from '@/lib/hr/employee-record';
import type { EsiKind, OpenCover, PfBase, PfKind } from '@/lib/hr/pay-types';
import { monthOptionsOf } from '@/lib/hr/pay-setup-text';
import { esiKindIn, heldIn, PF_SIDES } from '@/lib/hr/salary-text';

/** Deciding about PF and ESI of a person, and the facts that both hang on. The website's salary/CoverCard, CoverDialogs and FactsCard. */

export const COVER_WORDS = {
  nothingOpen: 'Nothing to decide.',
  notDecided: 'Not decided yet.',
  accepted: 'Proposal accepted',
  earlierMonths: 'What was paid for earlier months stays as it is.',
  month: 'Choose a month.',
  cover: 'Choose one of them.',
  sides: 'What PF is paid on',
  bothSign: 'Both sides sign for this. Keep the letter under Documents.',
  notHere: 'Another PF rate, pension on higher wages or an extra voluntary amount cannot be worked out here. Mark this person as not paid through payroll, and work the pay out by hand.',
  pfReason: 'Needed for new full pay, and when you decide something else than what is proposed.',
  esiReason: 'Needed when you decide something else than what is proposed.',
  whoReads: 'Only the Owner and HR can read it.',
  pfDone: 'PF decided',
  esiDone: 'ESI decided',
};
export const notRegisteredText = (scheme: 'PF' | 'ESI') => `The company is not registered for ${scheme}.`;

/** The months that a decision can be made for: from the first month of the new payroll on, and not before the person joins. `months`: those of useAskedMonth. */
export const monthsFor = (months: readonly string[], firstMonth: string | null, joiningDay: string | null): string[] =>
  months.filter((month) => (!firstMonth || month >= firstMonth) && (!joiningDay || month >= joiningDay.slice(0, 7)));
/** The month that a window opens with: the open one, the one that the page is about, this one, or the first there is. */
export const startMonth = (months: readonly string[], open: { month: string } | null, asked: string, today: string): string =>
  [open?.month, asked, today.slice(0, 7)].find((month) => month !== undefined && months.includes(month)) ?? months[0] ?? '';

/** `month`, `cover` and `sides`: '' while nothing is chosen, when what is proposed or what holds counts. */
export type CoverForm = { month: string; cover: string; sides: string; reason: string };
export const NOTHING_DECIDED: CoverForm = { month: '', cover: '', sides: '', reason: '' };

type Decided = { month: string };
/** What a window about PF or ESI comes to: the kind starts as what is proposed for the month, or else as what holds in it. */
function decided<Line extends Decided, Kind extends string>(covers: readonly Line[], open: OpenCover<Kind> | null, form: CoverForm, start: string, kindIn: (line: Line, month: string) => Kind) {
  const month = form.month || start;
  const asking = open?.month === month ? open : null;
  const held = heldIn(covers, month);
  const cover: Kind | '' = (form.cover as Kind | '') || (asking ? asking.cover ?? '' : held ? kindIn(held, month) : '');
  return { month, asking, held, cover, wrong: { ...(month ? {} : { month: COVER_WORDS.month }), ...(cover ? {} : { cover: COVER_WORDS.cover }) } };
}

const JUST_THE_LIMIT = PF_SIDES[0].value;
export function pfAsked({ covers, open }: NonNullable<EmployeePay['pf']>, form: CoverForm, start: string) {
  const asked = decided(covers, open, form, start, (line) => line.cover);
  const { held, cover } = asked;
  const sides = form.sides || (held ? `${held.employeeOn} ${held.employerOn}` : JUST_THE_LIMIT);
  return { ...asked, sides, asksSides: cover !== '' && cover !== 'OUT', needsSigns: sides !== JUST_THE_LIMIT };
}
export const esiAsked = ({ covers, open }: NonNullable<EmployeePay['esi']>, form: CoverForm, start: string) => decided(covers, open, form, start, esiKindIn);

const ofPerson = (employeeId: string, what: string) => `/payroll/employees/${encodeURIComponent(employeeId)}/${what}`;
const orNull = (reason: string) => reason.trim() || null;
/** Who is out pays on nothing, and the server still wants both sides. */
export function pfRequest(employeeId: string, { month, cover, sides }: { month: string; cover: PfKind | ''; sides: string }, reason: string, version: number): HrRequest {
  const [employeeOn, employerOn] = (cover === 'OUT' ? JUST_THE_LIMIT : sides).split(' ') as [PfBase, PfBase];
  return { path: ofPerson(employeeId, 'pf'), body: { month, cover, employeeOn, employerOn, reason: orNull(reason), version } };
}
export const esiRequest = (employeeId: string, { month, cover }: { month: string; cover: EsiKind | '' }, reason: string, version: number): HrRequest =>
  ({ path: ofPerson(employeeId, 'esi'), body: { month, cover, reason: orNull(reason), version } });

/** Exactly what was shown goes back. */
export const acceptRequest = (people: readonly AcceptedPerson[]): HrRequest => ({ path: '/payroll/covers/accept', body: { people } });
/** Why nothing was saved for one person, although the server answered. Null: it was. */
export const notAccepted = ({ left }: CoversAccepted): string | null => left[0]?.text ?? null;

export const FACT_WORDS = {
  title: 'Facts for PF, ESI and tax',
  done: 'Facts saved',
  notPaid: 'Not paid through payroll',
  asksNothing: 'The new payroll asks nothing about this person. A run of the payroll of before goes on paying the lines that are set.',
  whyNotPaid: 'Write why this person is not paid through payroll.',
  free: 'Free from professional tax',
  whyFree: 'Why free from professional tax',
  freeHelp: 'Only the Owner and HR read it. Write nothing about the health itself.',
  writeWhyFree: 'Write why this person is free from it.',
};
/** The server takes no earlier day for a fact about a person. */
export const FIRST_FACT_DAY = '1900-01-01';
const PAID = 'paid';

export const factRows = ({ disabilityFrom, notPaidFrom, ptFreeReason }: PayFacts): Fact[] => [
  ['Disability', disabilityFrom ? `From ${formatDate(disabilityFrom)}` : 'None'],
  [FACT_WORDS.notPaid, notPaidFrom ? `From ${formatMonth(notPaidFrom)}` : 'No'],
  ...(ptFreeReason !== undefined ? [[FACT_WORDS.free, ptFreeReason ? 'Yes' : 'No'] satisfies Fact] : []),
];
export const factNotes = ({ notPaidReason, ptFreeReason }: PayFacts): string[] => [...(notPaidReason ? [`Reason: ${notPaidReason}`] : []), ...(ptFreeReason ? [`${FACT_WORDS.whyFree}: ${ptFreeReason}`] : [])];

export type FactsForm = { disabilityFrom: string; notPaidFrom: string; notPaidReason: string; isFree: boolean; ptFreeReason: string };
export const factsFormOf = ({ disabilityFrom, notPaidFrom, notPaidReason, ptFreeReason }: PayFacts): FactsForm =>
  ({ disabilityFrom: disabilityFrom ?? '', notPaidFrom: notPaidFrom ?? PAID, notPaidReason: notPaidReason ?? '', isFree: !!ptFreeReason, ptFreeReason: ptFreeReason ?? '' });
export const isPaidHere = ({ notPaidFrom }: FactsForm) => notPaidFrom === PAID;

/** The month that is saved can stay, also when it is not one of `months` any more. */
export const notPaidOptions = (months: readonly string[], saved: string | null) => [
  { value: PAID, label: 'No, payroll pays this person' },
  ...monthOptionsOf([...(saved && !months.includes(saved) ? [saved] : []), ...months]).map(({ value, label }) => ({ value, label: `From ${label}` })),
];

export const factProblems = (form: FactsForm): Record<string, string> => ({
  ...(!isPaidHere(form) && !form.notPaidReason.trim() ? { notPaidReason: FACT_WORDS.whyNotPaid } : {}),
  ...(form.isFree && !form.ptFreeReason.trim() ? { ptFreeReason: FACT_WORDS.writeWhyFree } : {}),
});
/** All of them go together. Whether somebody is free only when it is another answer than the saved one, and never to a server that does not know it. */
export function factsRequest(employeeId: string, form: FactsForm, saved: PayFacts, version: number): HrRequest {
  const free = form.isFree ? form.ptFreeReason.trim() : null;
  const isPaid = isPaidHere(form);
  return {
    path: ofPerson(employeeId, 'statutory'),
    body: {
      disabilityFrom: form.disabilityFrom || null, notPaidFrom: isPaid ? null : form.notPaidFrom, notPaidReason: isPaid ? null : form.notPaidReason.trim(),
      ...(saved.ptFreeReason !== undefined && free !== saved.ptFreeReason ? { ptFreeReason: free } : {}), version,
    },
  };
}
