import { describeError, refusalDetails } from '@/lib/errors';
import type { HrRequest } from '@/lib/hr/answer-request';
import { addDays, formatDate, formatMonth } from '@/lib/hr/dates';
import { ADVANCES_PATH, salaryPath } from '@/lib/hr/hr-pages';
import type { OpenPoint, PaySetup } from '@/lib/hr/pay-types';
import { people } from '@/lib/hr/payroll-format';

/** What a company enters before the new payroll can start, its start, and the way back. The website's features/hr/payroll/setup/StartCard, StartDialogs and NumbersCard. */

export const SETUP_WORDS = {
  monthHint: 'From this month on the new payroll makes the runs. Months before it stay as they are.',
  /** The same whether somebody is undecided or not. */
  untold: 'Nothing else is missing here. The Owner sees whether PF and ESI are decided for everybody.',
  onlyOwner: 'Only the Owner starts it.',
  trial: 'Nothing of it is saved.',
  parts: 'Each earning and deduction needs a kind, which says how it counts for PF and ESI.',
  shopHint: 'People without a shop count for this one.',
  saved: 'Pay setup saved',
  takenBack: 'Start taken back',
} as const;
/** Words of this app alone, where no answer came back and the page has read again what became of it. */
export const SETUP_NOTES = {
  started: (firstMonth: string) => `It has started: the new payroll makes the runs from ${formatMonth(firstMonth)} on. You can close this window.`,
  isBack: 'The start is taken back. You can close this window.',
} as const;

export const startedText = (firstMonth: string) => `The new payroll makes the runs from ${formatMonth(firstMonth)} on. Months before it stay as they are.`;
export const readyText = (month: string) => `The days, PF, ESI and professional tax are ready for ${formatMonth(month)}. The start also looks at the pay parts, the pay of each person and the runs.`;

/** How the setup stands for the month that it is about. TOLD_LESS: nothing is missing that this person is told of. */
export type StartStands = 'MISSING' | 'TOLD_LESS' | 'READY' | 'STARTED';
export function startStands({ firstMonth, missing, tellsCovers }: Pick<PaySetup, 'firstMonth' | 'missing' | 'tellsCovers'>): StartStands {
  if (missing.length > 0) return 'MISSING';
  if (tellsCovers === false) return 'TOLD_LESS';
  return firstMonth ? 'STARTED' : 'READY';
}

/** The parts of the page Pay setup that something missing can be put right in. */
export type SetupPlace = 'SETTINGS' | 'NUMBERS' | 'ACCOUNTS' | 'PLACES';
const PLACES: Record<string, SetupPlace | undefined> = { DAYS_FROM: 'SETTINGS', PF_ESI: 'NUMBERS', DEFAULT_SHOP: 'NUMBERS', OTHER_STATE: 'PLACES', SHOP_PLACE: 'PLACES', PLACE_OPEN: 'PLACES', BOOK_ACCOUNTS: 'ACCOUNTS' };
/** Where on the page a point without a link leads. Undefined: nowhere. */
export const placeOf = ({ code, link }: Pick<OpenPoint, 'code' | 'link'>): SetupPlace | undefined => (link === null ? PLACES[code] : undefined);

/** Two things go with a start only when the Owner agrees. Each is asked about once the server has named it. */
export type StartForm = { endOldDeductions: boolean; deleteDrafts: boolean };
export const START_FORM: StartForm = { endOldDeductions: false, deleteDrafts: false };
type Window = Pick<PaySetup, 'month' | 'version'>;
export const startRequest = ({ month, version }: Window, agreed: StartForm): HrRequest => ({ path: '/payroll/start', body: { firstMonth: month, ...agreed, version } });
export const startText = (month: string) => `From ${formatMonth(month)} on the new payroll makes the runs. Months before it stay as they are and are never worked out again.`;
/** The questions, by the code of what the server names. */
export const startQuestions = (month: string): readonly { code: string; field: keyof StartForm; label: string }[] => [
  { code: 'OLD_DEDUCTIONS', field: 'endOldDeductions', label: `End the old deductions on ${formatDate(addDays(`${month}-01`, -1))}` },
  { code: 'DRAFT_EXISTS', field: 'deleteDrafts', label: `Delete the drafts for ${formatMonth(month)} and later, with everything typed into them` },
];
/** What still stops the start, each time the whole list. */
export function pointsOf(error: unknown): OpenPoint[] {
  const { open } = refusalDetails(error) as { open?: OpenPoint[] };
  return Array.isArray(open) ? open : [];
}

export const backRequest = ({ version }: Pick<PaySetup, 'version'>, bringBack: boolean): HrRequest => ({ method: 'DELETE', path: '/payroll/start', params: { bringBack, version } });
export const backText = (firstMonth: string) => `Payroll then makes the runs from ${formatMonth(firstMonth)} on as it did before. Drafts of the new payroll go, with everything typed for their months.`;
export const bringBackLabel = (endedPeople: number | null, firstMonth: string) => (endedPeople ? `Bring back the old deductions of ${people(endedPeople)} from ${formatMonth(firstMonth)} on` : 'Bring back the old deductions');
export const notBroughtText = (endedPeople: number | null, bringBack: boolean) => (!bringBack && endedPeople ? `${people(endedPeople)} then ${endedPeople === 1 ? 'stays' : 'stay'} without the deductions that the start has ended.` : null);
/** Whoever stands in the way: with a percentage in their pay, or with an open advance. */
export function peopleInTheWay(error: unknown): OpenPoint[] {
  const { people: named } = refusalDetails(error) as { people?: { id: string; name: string }[] };
  const isAdvance = describeError(error).code === 'ADVANCES_OPEN';
  return Array.isArray(named) ? named.map(({ id, name }) => ({ code: id, text: name, link: isAdvance ? ADVANCES_PATH : salaryPath(id) })) : [];
}

export function registrationText(isRegistered: boolean | null, since: string | null, code: string | null): string {
  if (isRegistered === null) return 'Nobody has said it yet';
  return isRegistered ? `Registered since ${since ? formatDate(since) : '—'}, code ${code ?? '—'}` : 'Not registered';
}
/** '': nobody has said it yet. */
type Registered = 'yes' | 'no' | '';
/** The registration for PF and ESI, and the shop for people without one. The fields have the names of the server. */
export type NumbersForm = { version: number; pfRegistered: Registered; pfCode: string; pfSince: string; esiRegistered: Registered; esiCode: string; esiSince: string; defaultShopId: string };
export const YES_OR_NO: { value: 'yes' | 'no'; title: string }[] = [{ value: 'yes', title: 'Yes' }, { value: 'no', title: 'No' }];
const registered = (isRegistered: boolean | null): Registered => (isRegistered === null ? '' : isRegistered ? 'yes' : 'no');

type Shop = { id: string; name: string; isActive: boolean };
/** Those in use, and the one of now. */
export const shopsToChoose = (shops: readonly Shop[], { defaultShopId }: Pick<PaySetup, 'defaultShopId'>) => shops.filter(({ id, isActive }) => isActive || id === defaultShopId).map(({ id, name }) => ({ value: id, label: name }));
/** `shops`: of `shopsToChoose`. A company with one shop has nothing to choose. */
export const numbersStart = (setup: PaySetup, shops: readonly { value: string }[]): NumbersForm => ({
  version: setup.version,
  pfRegistered: registered(setup.pfRegistered), pfCode: setup.pfCode ?? '', pfSince: setup.pfSince ?? '',
  esiRegistered: registered(setup.esiRegistered), esiCode: setup.esiCode ?? '', esiSince: setup.esiSince ?? '',
  defaultShopId: setup.defaultShopId ?? (shops.length === 1 ? shops[0].value : ''),
});
export function numbersProblems({ pfRegistered, pfCode, pfSince, esiRegistered, esiCode, esiSince }: NumbersForm): Record<string, string> {
  const [code, day] = ['Enter the code.', 'Choose the day.'];
  return {
    ...(pfRegistered === 'yes' && !pfCode.trim() ? { pfCode: code } : {}), ...(pfRegistered === 'yes' && !pfSince ? { pfSince: day } : {}),
    ...(esiRegistered === 'yes' && !esiCode.trim() ? { esiCode: code } : {}), ...(esiRegistered === 'yes' && !esiSince ? { esiSince: day } : {}),
  };
}
/** Without a registration there is no code and no day. */
const sent = (is: Registered, code: string, since: string) => ({ is: is === '' ? null : is === 'yes', code: is === 'yes' ? code.trim() : null, since: is === 'yes' ? since : null });
export function numbersRequest({ version, defaultShopId, ...typed }: NumbersForm): HrRequest {
  const [pf, esi] = [sent(typed.pfRegistered, typed.pfCode, typed.pfSince), sent(typed.esiRegistered, typed.esiCode, typed.esiSince)];
  return {
    method: 'PATCH', path: '/payroll/setup',
    body: { defaultShopId: defaultShopId || null, pfRegistered: pf.is, pfCode: pf.code, pfSince: pf.since, esiRegistered: esi.is, esiCode: esi.code, esiSince: esi.since, version },
  };
}
