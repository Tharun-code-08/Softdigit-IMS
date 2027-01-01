import { paise } from '@/lib/hr/amounts';
import { clockOf } from '@/lib/hr/clock';
import { addMonths, formatDate, formatMonth, monthName } from '@/lib/hr/dates';
import type { Due, DueFile, DueFileKind, DueKind, DuePayment, DueState, OpenFile } from '@/lib/hr/due-types';
import { inOwnersRunText, people, rupees } from '@/lib/hr/payroll-format';
import { sortRows } from '@/lib/hr/sort-rows';
import { statusWord, type StatusName } from '@/lib/hr/status-words';

/** What the company pays to an authority, from the website's features/hr/dues. Every amount is the server's. */
export const DUE_KINDS = { PF: 'PF', ESI: 'ESI', PROFESSIONAL_TAX: 'Professional tax', WELFARE_FUND: 'Welfare fund', INCOME_TAX: 'Income tax' };
/** What the company owes for a month, a half-year or a year, such as PF-2027-01. */
export const DUE_ID = /^[A-Z]{2,20}-20\d\d-(0[1-9]|1[0-2])$/;

/** "April to September 2026", "October 2026 to March 2027". `month`: the first one. */
export function halfYearText(month: string): string {
  const last = addMonths(month, 5);
  return `${month.slice(0, 4) === last.slice(0, 4) ? monthName(Number(month.slice(5, 7))) : formatMonth(month)} to ${formatMonth(last)}`;
}
export function dueName({ kind, month }: Pick<Due, 'kind' | 'month'>): string {
  switch (kind) {
    case 'PROFESSIONAL_TAX': return `Professional tax for ${halfYearText(month)}`;
    case 'WELFARE_FUND': return `Welfare fund for ${month.slice(0, 4)}`;
    case 'INCOME_TAX': return `Income tax on pay paid in ${formatMonth(month)}`;
    default: return `${kind} for ${formatMonth(month)}`;
  }
}

export const DUE_WORDS = {
  about: 'What the company owes for PF, ESI and taxes, added up from the approved runs.',
  noMoney: 'Nothing is paid or filed from here. Pay at the portal of the authority, then enter the challan.',
  nothing: { title: 'Nothing is due yet', body: 'What a month brings shows here once its payroll run is approved.' },
  /** For everybody but the Owner, who alone hears of what only their own run brings. */
  nothingToShow: 'Nothing shows here yet',
  /** What the server says of one that is not there. */
  gone: 'There is no approved run for this month.',
  ownersPayments: 'What was paid for this is with the Owner, who also enters payments.',
  ownTax: 'The company pays its own professional tax for each shop as well. Its amount is not known here.',
  incomeTax: 'Pay counts for the month in which it was paid. Until its payment is entered, it counts for the one in which it is due.',
  newerFirst: 'Take back the newer payment first.',
  lists: 'Lists to type from',
  aboutLists: 'They are no official forms. Each time is written into the change history.',
  /** Of any other file of payroll. */
  writtenDown: 'Each time is written into the change history.',
  files: 'Files for the portal',
  correct: { title: 'Correct this at the portal', body: 'It changed after the return was approved, and no file can put it right.' },
  correctFailed: 'Whether something in an approved return has to be corrected could not be looked up.',
} as const;

/** The words of a state are those of the website's status table. */
export const DUE_STATUS: Record<DueState, StatusName> = { OPEN: 'due-open', PART: 'due-part', PAID: 'run-paid', LATE: 'due-late' };
/** How a due stands, also where nobody may say what was paid. */
export const DUE_STANDS = ['LATE', 'OPEN', 'PART', 'PAID', 'SENT_BACK', 'OWNER'] as const;
export type DueStands = (typeof DUE_STANDS)[number];
export const standsOf = ({ state, waits }: Pick<Due, 'state' | 'waits'>): DueStands => state ?? (waits ? 'SENT_BACK' : 'OWNER');
export function standsText(stands: DueStands): string {
  if (stands === 'SENT_BACK') return 'Run sent back';
  return stands === 'OWNER' ? 'The Owner knows' : statusWord(DUE_STATUS[stands]);
}

export type DuesAsked = { kind?: string; state?: string };
/** What the list can be cut down to: only what there is. */
export const kindsIn = (dues: readonly Due[]): DueKind[] => (Object.keys(DUE_KINDS) as DueKind[]).filter((kind) => dues.some((due) => due.kind === kind));
export const standsIn = (dues: readonly Due[]): DueStands[] => DUE_STANDS.filter((stands) => dues.some((due) => standsOf(due) === stands));
/** What is asked for in an address, as far as there is anything of it. A kind from an old link, of which there is nothing any more, counts as none. */
export function askedDues(dues: readonly Due[], { kind, state }: DuesAsked): { kind?: DueKind; state?: DueStands; shown: Due[] } {
  const chosen = { kind: kindsIn(dues).find((one) => one === kind), state: standsIn(dues).find((one) => one === state) };
  return { ...chosen, shown: dues.filter((due) => (!chosen.kind || due.kind === chosen.kind) && (!chosen.state || standsOf(due) === chosen.state)) };
}

/** The order of the list. The server has what is still to pay first, by its last day. */
export const DUE_ORDERS = [{ value: 'SERVER', label: 'What is still to pay first' }, { value: 'EARLIEST', label: 'The earliest last day first' }, { value: 'LATEST', label: 'The latest last day first' }] as const;
export type DueOrder = (typeof DUE_ORDERS)[number]['value'];
export const orderedDues = (dues: readonly Due[], order: DueOrder): Due[] =>
  order === 'SERVER' ? [...dues] : sortRows(dues, [{ key: 'SERVER', label: '', of: () => '' }, { key: 'DAY', label: '', of: ({ dueOn }) => dueOn ?? '' }], { by: 'DAY', isTurned: order === 'LATEST' });

const dayText = (day: string | null) => (day ? formatDate(day) : 'Not known');
/** A moment, by the clocks of the company. */
const stampDay = (instant: string) => formatDate(clockOf(instant).date);

/** One row of the list. `stands`: in words where there is no state. */
export function dueRow({ dueOn, movedReason, amount, paid, state, waits }: Due): { about: string; amount: string; below?: string; statuses: StatusName[]; stands?: string } {
  return {
    about: `Last day: ${dayText(dueOn)}${movedReason ? ', changed' : ''}`,
    amount: rupees(waits ? null : amount),
    ...(paid !== null ? { below: `Paid ${rupees(paid)}` } : {}),
    statuses: state ? [DUE_STATUS[state]] : [],
    ...(state ? {} : { stands: standsText(standsOf({ state, waits })) }),
  };
}

export const lastDayText = ({ dueOn }: Pick<Due, 'dueOn'>) => dayText(dueOn);
export const dueLines = ({ lines }: Pick<Due, 'lines'>) => lines.map(({ name, amount, dueOn }) => ({ label: dueOn ? `${name}, by ${formatDate(dueOn)}` : name, amount: rupees(amount) }));

/** Why the numbers are not the whole amount, or for the Owner, whose are in it too. */
export function ownersNote(count: number, isOwner: boolean): string | null {
  if (!count) return null;
  return isOwner ? `${inOwnersRunText(count)}. They are in these numbers, and nobody else sees them.` : `${inOwnersRunText(count)}. They are not in these numbers, and only the Owner enters what was paid.`;
}
/** What has to be known before the numbers. */
export function notesBefore({ kind, waits, inOwnersRun, payments }: Due, isOwner: boolean): { ofOwner: string | null; sentBack: string | null } {
  return {
    ofOwner: ownersNote(inOwnersRun, isOwner) ?? (payments ? null : DUE_WORDS.ownersPayments),
    sentBack: waits ? `${kind === 'PF' || kind === 'ESI' ? 'The run of this month' : 'The run that it came from'} was sent back. What has to be paid is here again once the run is approved. What was paid and filed before stays.` : null,
  };
}
/** For a window that is open while the run is sent back, somebody is hidden, or the plan ends. `pays`: of dueSteps. Null: a payment can be entered. */
export const whyNoPayment = (due: Due, pays: boolean): string | null => (pays ? null : notesBefore(due, false).sentBack ?? (due.payments ? 'You cannot enter a payment any more.' : DUE_WORDS.ownersPayments));
/** What the amount does not have in it, or how it counts. */
export const notesAfter = ({ kind, takenBefore }: Pick<Due, 'kind' | 'takenBefore'>): string[] => [
  ...(takenBefore ? [`Tax that was taken before ${formatMonth(takenBefore)} is not in this amount.`] : []),
  ...(kind === 'PROFESSIONAL_TAX' ? [DUE_WORDS.ownTax] : []),
  ...(kind === 'INCOME_TAX' ? [DUE_WORDS.incomeTax] : []),
];

/** What is still to be paid; 0 when more was paid. The server sends the two amounts and not what is between them. */
export const openAmount = ({ amount, paid }: Pick<Due, 'amount' | 'paid'>): string => (Math.max(0, paise(amount) - paise(paid ?? 0)) / 100).toFixed(2);

/** `hasBooks`: the books are in use, so a payment without an entry has to say so. */
export function paymentText({ paidOn, interest, fee, by, account, staysOpen, takenBack }: DuePayment, hasBooks: boolean): string {
  if (takenBack) return `Taken back by ${takenBack.by} on ${stampDay(takenBack.at)}: ${takenBack.reason}`;
  const more = [paise(interest) > 0 && `${rupees(interest)} interest`, paise(fee) > 0 && `${rupees(fee)} fee`].filter(Boolean).join(' and ');
  const stays = staysOpen ? `. ${rupees(staysOpen)} of it is professional tax that no salary took, and stays open there on the account for professional tax` : '';
  return `Paid on ${formatDate(paidOn)}${more && `, and ${more}`}. Entered by ${by}${account ? `. In the books, paid from ${account}${stays}` : hasBooks ? '. Not in the books' : ''}`;
}

const FILES: Record<DueFileKind, string> = { MONTH: 'File of the month', ARREARS: 'File of arrears' };
export const fileName = ({ what, ownerOnly }: Pick<DueFile, 'what' | 'ownerOnly'>) => `${FILES[what]}${ownerOnly ? ", the Owner's run" : ''}`;
export const openFileText = ({ what, people: count }: OpenFile) => `${people(count)} in no approved return yet${what === 'ARREARS' ? ' with all of their amounts' : ''}`;
/** The server does not tell everybody how many people are in a file. */
export const madeFileTitle = (file: DueFile) => `${fileName(file)}${file.people !== null ? `, ${people(file.people)}` : ''}`;
export const madeFileText = ({ by, at, approvedOn }: DueFile) => `Made by ${by} on ${stampDay(at)}. ${approvedOn ? `The return was approved on ${formatDate(approvedOn)}.` : 'The return is not approved yet.'}`;

export type DueList = { name: string; placeId?: string };
/** The lists to type from: of professional tax one for each place, because each has its own office. */
export function listsOf({ kind, lines }: Pick<Due, 'kind' | 'lines'>): DueList[] {
  if (kind === 'WELFARE_FUND' || kind === 'INCOME_TAX') return [{ name: DUE_KINDS[kind] }];
  // A place can have several lines.
  return [...new Map(lines.flatMap(({ place, placeId }) => (place && placeId ? [[placeId, { name: place, placeId }] as const] : []))).values()];
}

/** What somebody can do about a due. `changes` and `takesFiles`: of usePayRights (hooks/use-hr-payroll). The file and the lists have whole numbers of each person. */
export function dueSteps(due: Due, { changes, takesFiles }: { changes: boolean; takesFiles: boolean }) {
  return {
    changes,
    pays: changes && due.payments !== null && !due.waits,
    makesFiles: changes && takesFiles,
    lists: changes && takesFiles && !due.waits ? listsOf(due) : [],
    /** What no file can put right is known only once a return is approved. */
    seesCorrections: takesFiles && due.files.some(({ approvedOn }) => approvedOn !== null),
  };
}
