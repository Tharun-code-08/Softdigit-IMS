import { paise, sentAmount, sumOf, wrongAmount } from '@/lib/hr/amounts';
import type { HrRequest } from '@/lib/hr/answer-request';
import { formatDate, formatMonth, longDate } from '@/lib/hr/dates';
import type { Fact } from '@/lib/hr/employee-record';
import { dayOf } from '@/lib/hr/job-text';
import { ANOTHER_ONE, LAST_TRY } from '@/lib/hr/lost-tries';
import { cutsOf, isStillOpen, isUntouched, nameOfRun, owedName, planText } from '@/lib/hr/owed-text';
import type { AdvanceLimits, Closing, NewAdvance, OwedEntry, OwedMove, PaidBack, WithAccount } from '@/lib/hr/owed-types';
import type { ListedRun, PaidHow } from '@/lib/hr/pay-types';
import { rupees } from '@/lib/hr/payroll-format';
import type { PersonRef } from '@/lib/hr/people';

/** Advances and what else is owed: what stands on the pages, what somebody can do about one of them, and what is sent. The website's payroll/owed. */

export const OWED_WORDS = {
  about: 'What was given in advance, what was overpaid, and deductions that did not fit into the pay.',
  nobody: 'Nobody owes anything.',
  /** For everybody but the Owner: nobody else is told of everything. */
  nothingHere: 'Nothing to show here.',
  noneYet: 'Advances stand here once they are given, and what a run could not take whole.',
  give: 'Give an advance',
  gone: 'This is not there any more.',
  before: 'Below is what stood here before.',
  ownerOnly: 'Only the Owner changes this.',
  noMoves: 'Nothing has been taken or paid back yet.',
  moves: 'What happened',
  noRun: 'No run takes this any more.',
  collect: 'Collect it outside payroll and record it here, or give up the rest.',
  leaverRun: 'The next leaver run takes what fits into the pay. No monthly run does.',
  whatFits: 'A run takes only what fits into the pay. The rest is still open, and without another pay it stays open.',
  // The windows.
  whoReads: 'Everybody who sees pay can read it.',
  writeWhy: 'Write why.',
  chooseDay: 'Choose the day.',
  cutHelp: 'So much is planned for each month. Less is taken when the pay is too small.',
  sameCut: 'It is this amount already.',
  skipHelp: 'Nothing is taken for this advance in the months with a tick.',
  planDone: 'Plan changed',
  paidOn: 'Paid back on',
  number: 'Number of the transfer or cheque',
  writeNumber: 'Type the number of the transfer or the cheque.',
  onlyOnceThere: 'Record it only once the money is there: nothing is collected here.',
  neverGiven: 'Only when the money was never given. Nothing is taken for it then.',
  staysInBooks: 'In the books it stays under Employee Advances. Ask your accountant to close it there.',
  lastTry: LAST_TRY,
  meanwhile: 'Something was taken or paid back meanwhile.',
  mistakeDone: 'Closed as entered by mistake',
  givenUpDone: 'The rest is given up',
  takenBackDone: 'Taken back',
  inBooks: 'In the books. Everybody who can open them sees the amount, but no name.',
  // Giving one.
  choosePerson: 'Choose a person.',
  chooseMonth: 'Choose a month.',
  givenOnHelp: 'Is it from before the new payroll? Enter the day it was given, and as the amount what is still open.',
  firstCut: 'First cut with the pay of',
  /** Of somebody whose last month is paid, or whom payroll does not pay. The website has an empty list then. */
  noMonth: 'No month of this person is still to be paid, so no cut can be planned.',
  payYourself: 'Pay the money yourself: nothing is transferred here.',
};

/** What can be done with one that is still open. */
export type OwedStep = 'CUT' | 'SKIP' | 'PAID_BACK' | 'GIVEN_UP' | 'MISTAKE';
export const OWED_STEPS: Record<OwedStep, string> = { PAID_BACK: 'Paid back outside payroll', CUT: 'Change the cut', SKIP: 'Skip a month', GIVEN_UP: 'Give up the rest', MISTAKE: 'Entered by mistake' };
/** In the order of their buttons. The server says whether this person may change it at all. */
export function owedSteps(entry: OwedEntry, mayChange: boolean): OwedStep[] {
  if (!mayChange || !isStillOpen(entry)) return [];
  const isAdvance = entry.kind === 'ADVANCE';
  const isPossible: Record<OwedStep, boolean> = { PAID_BACK: true, CUT: isAdvance, SKIP: isAdvance && entry.canSkip.length > 0, GIVEN_UP: true, MISTAKE: isAdvance && isUntouched(entry) };
  return (Object.keys(OWED_STEPS) as OwedStep[]).filter((step) => isPossible[step]);
}

/** Whether the run that took it still waits for its approval, and can be sent back. `runs`: those that this person is told of, for an older server, which does not say it with the run. */
export const isInReview = ({ what, run }: Pick<OwedMove, 'what' | 'run'>, runs: readonly Pick<ListedRun, 'id' | 'status'>[]): boolean =>
  what === 'TAKEN' && run !== null && (run.isApproved === undefined ? runs.some(({ id, status }) => id === run.id && status === 'REVIEW') : !run.isApproved);
/** What comes first while a run in review cuts something of it: that counts as taken, so the steps below cannot put all of it right. Null: no run does. */
export function inReviewText({ kind, moves }: Pick<OwedEntry, 'kind' | 'moves'>, runs: readonly Pick<ListedRun, 'id' | 'status'>[]): string | null {
  const waiting = moves.filter((move) => isInReview(move, runs));
  const names = [...new Set(waiting.flatMap(({ run }) => (run ? [nameOfRun(run)] : [])))];
  if (names.length === 0) return null;
  const isNothingElse = moves.every((move) => move.takenBack !== null || waiting.includes(move));
  const isOne = names.length === 1;
  return [
    `${rupees(sumOf(waiting.map(({ amount }) => amount)))} of this is cut by ${names.join(' and ')}, which ${isOne ? 'is' : 'are'} not approved yet.`,
    `${kind === 'ADVANCE' && isNothingElse ? 'Was it entered by mistake, or is all of it paid back?' : 'Is all of it paid back?'} Then send ${isOne ? 'that run' : 'those runs'} back to draft first.`,
  ].join(' ');
}

/** Below the name in the list. What is closed has no plan any more. */
export function rowText(entry: OwedEntry): string {
  const { amount, monthlyCut, nextCut } = entry;
  const isOpen = isStillOpen(entry);
  return [`Amount ${rupees(amount)}`, isOpen && monthlyCut ? `${rupees(monthlyCut)} a month` : '', isOpen && nextCut ? `next planned cut ${formatMonth(nextCut)}` : ''].filter(Boolean).join(', ');
}

/** The account of one of them, as the server has worked it out. */
export function owedFacts(entry: OwedEntry): Fact[] {
  const { kind, fromBefore, amount, taken, paidBack, givenUp, left, monthlyCut, nextCut, skipped } = entry;
  const facts: Fact[] = [['Still open', rupees(left)], [fromBefore ? 'Open at the start of the new payroll' : 'Amount', rupees(amount)]];
  if (paise(taken) > 0) facts.push(['Taken by payroll', rupees(taken)]);
  if (paise(paidBack) > 0) facts.push(['Paid back outside payroll', rupees(paidBack)]);
  if (paise(givenUp) > 0) facts.push(['Given up', rupees(givenUp)]);
  if (kind !== 'ADVANCE' || !isStillOpen(entry)) return facts;
  facts.push(['Planned a month', rupees(monthlyCut)], ['Next planned cut', nextCut ? formatMonth(nextCut) : 'None']);
  if (skipped.length > 0) facts.push(['Skipped', skipped.map(formatMonth).join(', ')]);
  return facts;
}

/** Which run still takes something of it. `title`: somebody has to do something about it, or knows that the person has left. Null: nothing is open. */
export function takenByText(entry: OwedEntry): { title: string | null; text: string } | null {
  const { employee: { name }, lastDay, inMonthlyRun, noRun } = entry;
  if (!isStillOpen(entry)) return null;
  const left = lastDay ? `${name} left on ${longDate(lastDay)}.` : '';
  if (noRun) return { title: OWED_WORDS.noRun, text: [left, OWED_WORDS.collect].filter(Boolean).join(' ') };
  // The last day alone does not say so, because its month can be open.
  return left && inMonthlyRun === false ? { title: left, text: OWED_WORDS.leaverRun } : { title: null, text: OWED_WORDS.whatFits };
}

/** Below what happened: when, by whom, and whether it still counts. */
export function moveNotes({ what, day, run, by, reference, reason, takenBack }: OwedMove): string[] {
  // Without a run its day stands in its name already.
  const when = [day && (what !== 'TAKEN' || run) ? formatDate(day.slice(0, 10)) : '', by ? `entered by ${by}` : ''].filter(Boolean).join(', ');
  return [when, reference ? `Number: ${reference}` : '', reason ? `Reason: ${reason}` : '', takenBack ? `Taken back by ${takenBack.by} on ${formatDate(dayOf(takenBack.at))}: ${takenBack.reason}` : ''].filter(Boolean);
}
/** The address of the website. By its id, as the run of a leaver has no month of its own there. */
export const runOfMovePath = ({ id }: { id: string }) => `/hr/payroll/runs/${encodeURIComponent(id)}`;

/** "Asha Rao, Advance of 3 Dec 2026" */
export const aboutEntry = (entry: OwedEntry) => `${entry.employee.name}, ${owedName(entry)}`;
export const stillOpenText = ({ left }: Pick<OwedEntry, 'left'>) => `${rupees(left)} is still open.`;

const PATH = '/payroll/advances';
const pathOf = (id: string, step = '') => `${PATH}/${encodeURIComponent(id)}${step}`;
const reasonMissing = (reason: string): Record<string, string> => (reason.trim() ? {} : { reason: OWED_WORDS.writeWhy });

/** Another cut a month, or months in which nothing is taken. The one of the two that the window is not about goes back as it is. */
export type PlanForm = { monthlyCut: string; skipped: string[]; reason: string };
export const planFormOf = ({ monthlyCut, skipped }: OwedEntry): PlanForm => ({ monthlyCut: monthlyCut ?? '', skipped, reason: '' });
/** A month that is paid already cannot change any more. */
export const skippedBefore = ({ skipped, canSkip }: OwedEntry) => skipped.filter((month) => !canSkip.includes(month));
export const isSameSkips = ({ skipped, canSkip }: OwedEntry, form: PlanForm) => canSkip.every((month) => form.skipped.includes(month) === skipped.includes(month));
export function planProblems(entry: OwedEntry, form: PlanForm, skips: boolean): Record<string, string> {
  const wrong = skips ? undefined : wrongAmount(form.monthlyCut) ?? (paise(sentAmount(form.monthlyCut)) === paise(entry.monthlyCut ?? 0) ? OWED_WORDS.sameCut : undefined);
  return { ...(wrong ? { monthlyCut: wrong } : {}), ...reasonMissing(form.reason) };
}
export const planRequest = ({ id, monthlyCut, version }: OwedEntry, form: PlanForm, skips: boolean): HrRequest => ({
  method: 'PATCH', path: pathOf(id), body: { monthlyCut: skips ? monthlyCut ?? '' : sentAmount(form.monthlyCut), skipped: [...form.skipped].sort(), reason: form.reason.trim(), version },
});

/** Money that came back outside payroll. */
export type PaidBackForm = { amount: string; paidOn: string; how: PaidHow; reference: string };
export const newPaidBack = (today: string): PaidBackForm => ({ amount: '', paidOn: today, how: 'CASH', reference: '' });
export const paidBackOf = ({ amount, paidOn, how, reference }: PaidBackForm, account: WithAccount): PaidBack => ({ amount: sentAmount(amount), paidOn, how, reference: how === 'CASH' ? null : reference.trim(), ...account });
/** `isLost`: exactly this was sent and got no answer. When it is stored, less is left than before, and it still has to go through once more. */
export function paidBackProblems({ amount, paidOn, how, reference }: PaidBackForm, { left, isLost }: { left: string; isLost: boolean }): Record<string, string> {
  const wrong = wrongAmount(amount) ?? (!isLost && paise(sentAmount(amount)) > paise(left) ? `At most ${rupees(left)} is left.` : undefined);
  return { ...(wrong ? { amount: wrong } : {}), ...(paidOn ? {} : { paidOn: OWED_WORDS.chooseDay }), ...(how !== 'CASH' && !reference.trim() ? { reference: OWED_WORDS.writeNumber } : {}) };
}
export const paidBackRequest = (id: string, content: PaidBack, key: string): HrRequest => ({ path: pathOf(id, '/paid-back'), body: { ...content, key } });

/** `left`: what this person has read and agreed to give up. */
export const closingOf = (as: Closing['as'], reason: string, left: string): Closing => ({ as, reason: reason.trim(), ...(as === 'GIVEN_UP' ? { left } : {}) });
export const closeRequest = (id: string, content: Closing, key: string): HrRequest => ({ path: pathOf(id, '/close'), body: { ...content, key } });

/** As the server keeps what was typed: in one line, with one space between the words. */
const tidy = (text: string | null) => text && text.trim().replace(/\s+/g, ' ');
const isMoveOf = (move: OwedMove, content: PaidBack | Closing): boolean =>
  'as' in content
    ? move.what === content.as && move.reason === tidy(content.reason)
    : move.what === 'PAID_BACK' && move.how === content.how && move.day === content.paidOn && move.reference === tidy(content.reference) && paise(move.amount) === paise(content.amount);
/** The ids of everything that was entered. */
export const movesEntered = ({ moves }: Pick<OwedEntry, 'moves'>): string[] => moves.flatMap(({ id }) => id ?? []);
/**
 * Whether something that got no answer stands there by now, and was not among the `known` ones when it was sent. Also when it was taken
 * back since: for its key the server would write nothing and still answer that all is well.
 */
export const isStoredIn = ({ moves }: Pick<OwedEntry, 'moves'>, known: readonly string[], content: PaidBack | Closing): boolean =>
  moves.some((move) => move.id !== null && !known.includes(move.id) && isMoveOf(move, content));

/** Asked for twice the server does it once. */
export const takeBackMoveRequest = (id: string, move: OwedMove, reason: string): HrRequest => ({ path: pathOf(id, `/paid-back/${encodeURIComponent(move.id ?? '')}/take-back`), body: { reason: reason.trim() } });

/** An advance that somebody was given. */
export type AdvanceForm = { person: PersonRef | null; amount: string; givenOn: string; monthlyCut: string; firstCut: string; reason: string };
export const newAdvance = (today: string): AdvanceForm => ({ person: null, amount: '', givenOn: today, monthlyCut: '', firstCut: '', reason: '' });
/** The server takes no earlier day. */
export const FIRST_ADVANCE_DAY = '2000-01-01';
/** Another person and another day have other months. One that is still there stays chosen. */
export const firstCutOf = (limits: AdvanceLimits | undefined, chosen: string): string => (limits?.firstCuts.includes(chosen) ? chosen : limits?.firstCuts[0] ?? '');
export const limitsText = ({ most, mostCut, open }: AdvanceLimits) =>
  `At most ${rupees(most)}, and ${rupees(mostCut)} a month.${paise(open) > 0 ? ` ${rupees(open)} of other advances is still open.` : ''}`;
/** Null while an amount is missing. The server refuses a plan that is too long. */
export function planned({ amount, monthlyCut }: Pick<AdvanceForm, 'amount' | 'monthlyCut'>, limits: AdvanceLimits | undefined, firstCut: string): string | null {
  const cuts = wrongAmount(amount) || wrongAmount(monthlyCut) ? null : cutsOf(sentAmount(amount), sentAmount(monthlyCut));
  if (!limits || cuts === null || !firstCut) return null;
  return cuts > limits.cuts ? `That needs ${cuts} cuts. At most ${limits.cuts} are possible.` : `Planned: ${planText(cuts, firstCut)}.`;
}
export const advanceOf = ({ person, amount, givenOn, monthlyCut, reason }: AdvanceForm, firstCut: string, account: WithAccount): NewAdvance =>
  ({ employeeId: person?.id ?? '', amount: sentAmount(amount), givenOn, monthlyCut: sentAmount(monthlyCut), firstCut, reason: reason.trim(), ...account });
export function advanceProblems({ person, amount, givenOn, monthlyCut, reason }: AdvanceForm, firstCut: string): Record<string, string> {
  const [wrongWhole, wrongCut] = [wrongAmount(amount), wrongAmount(monthlyCut)];
  return {
    ...(person ? {} : { person: OWED_WORDS.choosePerson }), ...(wrongWhole ? { amount: wrongWhole } : {}), ...(givenOn ? {} : { givenOn: OWED_WORDS.chooseDay }),
    ...(wrongCut ? { monthlyCut: wrongCut } : {}), ...(person && !firstCut ? { firstCut: OWED_WORDS.chooseMonth } : {}), ...reasonMissing(reason),
  };
}
/** Whether the same advance stands there already, such as one whose answer was lost on a page that was left since. One that was entered by mistake does not count. */
export const isListed = (entries: readonly OwedEntry[], { employeeId, amount, givenOn }: Pick<NewAdvance, 'employeeId' | 'amount' | 'givenOn'>): boolean =>
  entries.some(({ kind, employee, moves, ...one }) => kind === 'ADVANCE' && employee.id === employeeId && one.givenOn === givenOn && paise(one.amount) === paise(amount) && !moves.some(({ what, takenBack }) => what === 'MISTAKE' && !takenBack));
/** Who, how much and what follows, asked once more before it is written down. `hasLost`: another one may be there already. `isThere`: the same one is. */
export const giveQuestion = ({ person, amount, givenOn }: AdvanceForm, plan: string | null, { hasLost, isThere }: { hasLost: boolean; isThere: boolean }) => ({
  title: `Write down ${rupees(sentAmount(amount))} for ${person?.name ?? ''}?`,
  follows: [`Given on ${longDate(givenOn)}.`, ...(plan ? [plan] : []), OWED_WORDS.payYourself],
  warning: isThere ? 'The list has an advance of this person with the same day and the same amount already. If this is another one, both count.' : hasLost ? ANOTHER_ONE.message : null,
  label: hasLost || isThere ? ANOTHER_ONE.confirmLabel : 'Save',
});
export const giveRequest = (content: NewAdvance, key: string): HrRequest => ({ path: PATH, body: { ...content, key } });
