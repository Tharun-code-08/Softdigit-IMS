import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { hrRefusal } from '../../common/auth/hr-office.service';
import { monthInWords, type ClosedMonth } from '../hr-setup/month-lock';
import { inWords } from '../hr-setup/refusals';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { inDays, type Wrong } from './leave-rules';

/** Every refusal has a code. One about a field names it as the body does, so the page puts the sentence beside it. */
type About = { field?: string; typeId?: string };
const wrong = (code: string, message: string, details: About & { field: string }) => new BadRequestException({ code, message, details });
const conflict = (code: string, message: string, details?: About & Record<string, unknown>) => new ConflictException({ code, message, ...(details && { details }) });

export const leaveOff = () => new ForbiddenException({ code: 'LEAVE_OFF', message: 'Leave has no first day yet. Set it in the settings first.' });
/** In the app, where nobody can set anything. */
export const leaveNotHere = () => new ForbiddenException({ code: 'LEAVE_OFF', message: 'Leave is not switched on for your company yet.' });
export const tooFarBack = (firstDay: Date) => conflict('TOO_FAR_BACK', `You can ask for leave from ${inWords(firstDay)} on. Ask HR about an older day.`, { firstDay: formatDay(firstDay) });
export const ownRecord = () => hrRefusal('OWN_RECORD', 'This is your own record. Only the Owner can change your leave.');
/** A key that came with something else before. */
export const sentBefore = () => conflict('KEY_USED', 'This was sent before with other content.');

export const noSuchType = () => new NotFoundException({ code: 'TYPE_NOT_FOUND', message: 'This leave type was not found. Load the page again.' });
export const noSuchRules = () => new NotFoundException({ code: 'RULES_NOT_FOUND', message: 'This change was not found. It may have been taken back already.' });
export const nameTaken = (field: string, name: string) => conflict('NAME_TAKEN', `There is already a leave type called "${name}".`, { field });
export const kindInUse = (field: string) => conflict('KIND_IN_USE', 'There is already a type of this kind in use.', { field });
export const typeStays = () => conflict('TYPE_STAYS', 'Earned, sick and casual leave can be changed, not archived.', { field: 'archived' });
export const typeInUse = (until: Date) => conflict('TYPE_IN_USE', `There is leave of this type until ${inWords(until)}. Cancel it, or archive the type after that day.`, { field: 'archived' });
export const typeAskedFor = () => conflict('TYPE_IN_USE', 'Somebody has asked for leave of this type. Decide about it first.', { field: 'archived' });
export const typeArchived = () => conflict('TYPE_ARCHIVED', 'This type is in the archive. Take it out first.');
export const rulesHaveStarted = () => conflict('RULES_HAVE_STARTED', 'These rules have started. Change them from today or a later day instead.');
export const onlyRules = () => conflict('ONLY_RULES', 'A leave type needs rules. Archive the type instead.');
export const rulesRefused = ({ code, message, field }: Wrong) => wrong(code, message, { field });
/** `next`: the first day of the next leave year. */
export const yearIsGiven = (next: Date) => wrong('CREDIT_WITH_THE_YEAR', `Days of this leave year are given already. How they are given can change on ${inWords(next)}.`, { field: 'validFrom' });

export const leaveRestsOnRules = ([first, ...others]: string[]) =>
  conflict('LEAVE_RESTS_ON_IT', `These rules would take away days that approved leave of ${first}${others.length ? ` and ${others.length} more` : ''} was paid from. Change that leave first.`);
export const startIsClosed = () => conflict('LEAVE_HAS_BALANCES', 'There are balances already, so this cannot change any more.');
export const leaveAskedFor = () => conflict('LEAVE_ASKED_FOR', 'Somebody has asked for leave. Decide about it first.', { field: 'value' });
/** Of a setting: with this value a type would be given in another way from inside a leave year on. */
export const switchInsideAYear = (type: string, { code, message }: Wrong) => conflict(code, `This does not fit the leave type "${type}". ${message}`, { field: 'value' });

export const notStarted = (from: Date) => conflict('LEAVE_NOT_STARTED', `Leave starts on ${inWords(from)}. Until then enter the opening balance.`);
export const typeNotPossible = () => wrong('TYPE_NOT_POSSIBLE', 'Choose a leave type with a balance that is for this person on that day.', { field: 'typeId' });
export const tooManyTaken = (most: number) => conflict('BELOW_ZERO', `At most ${inDays(most)} can be taken away. Otherwise a balance falls below zero.`, { field: 'days', most });

/** Of the opening balance of one person. The page has a field for each type, so each of these names the type. */
export const notHereThen = (name: string, day: Date) => conflict('NOT_HERE_THEN', `${name} did not work here on ${inWords(day)}.`);
export const typeNotForThem = (typeId: string) => wrong('TYPE_NOT_POSSIBLE', 'This type is not for this person.', { field: 'typeId', typeId });
export const openingTooLow = (typeId: string, least: number) => conflict('BELOW_ZERO', `At least ${inDays(least)}. Otherwise a balance falls below zero.`, { field: 'days', typeId, least });
/** A paid month is never opened again, so then only a line on an open day is left. `inFile`: in a row of a file, which cannot be saved with it. */
export function whyOpeningIsKept({ month, isPaid, onlyOwnerKnows }: Pick<ClosedMonth, 'month' | 'isPaid' | 'onlyOwnerKnows'>, name: string, { inFile = false } = {}): { code: 'MONTH_PAID' | 'MONTH_LOCKED'; text: string } {
  const instead = `${inFile ? 'delete the row and ' : ''}use "Add or take days" instead.`;
  return {
    code: isPaid && !onlyOwnerKnows ? 'MONTH_PAID' : 'MONTH_LOCKED',
    text: `${monthInWords(parseDay(month))} is closed and keeps what ${name} had left then. ${isPaid ? `${instead[0].toUpperCase()}${instead.slice(1)}` : `Open the month again first, or ${instead}`}`,
  };
}
export const openingIsKept = (closed: ClosedMonth, name: string) => {
  const { code, text } = whyOpeningIsKept(closed, name);
  return conflict(code, text, { month: closed.month.slice(0, 7), by: closed.by, at: closed.at.toISOString() });
};

/** Of the end of a leave year. The page reads the code, people read the message. */
export const WHY_NOT_CONFIRM = ['MONTH_OPEN', 'EARLIER_YEAR', 'ALREADY_CONFIRMED'] as const;
export type WhyNotConfirm = (typeof WHY_NOT_CONFIRM)[number];
/** `closes`: the company closes its months. Then the days of a month can change until it is closed, however old they are; elsewhere they are over by themselves. */
export const whyNotConfirmText = (code: WhyNotConfirm, lastDay: Date, closes: boolean): string => ({
  MONTH_OPEN: `The days until ${inWords(lastDay)} can still change. ${closes ? 'Close that month first, under Month close.' : 'Wait until they can no longer change.'}`,
  EARLIER_YEAR: 'Leave years are confirmed in order. An earlier one still waits.',
  ALREADY_CONFIRMED: 'This leave year is confirmed, and nothing has changed since.',
})[code];
export const cannotConfirm = (code: WhyNotConfirm, lastDay: Date, closes: boolean) => conflict(code, whyNotConfirmText(code, lastDay, closes));
export const noSuchYear = () => new NotFoundException({ code: 'NOT_FOUND', message: 'This leave year is not over, or leave was not kept here then.' });
export const yearHasChanged = () => conflict('CHANGED_MEANWHILE', 'Something has changed since you opened this window. Close it, and look at the numbers again.');
/** The numbers of many people are sent together, so the sentence says whose it is about. */
type Whose = { employeeId: string; typeId: string; person: string; type: string };
export const notAsMany = ({ person, type, ...whose }: Whose, least: number, most: number) => conflict('NOT_POSSIBLE', `${person}, ${type}: ${least === most ? `only ${inDays(most)} can come over.` : `choose from ${least} to ${inDays(most)}.`}`, { ...whose, field: 'carriedOver', least, most });
export const notInTheYear = ({ person, type, ...whose }: Whose) => conflict('NOT_IN_THE_YEAR', `${person} has no days of ${type} at the end of the year. Load the page again.`, whose);

/** Of leave that is recorded or changed. In a list of many people they are the answer in the line of one of them. */
export const noSuchLeave = () => new NotFoundException({ code: 'NOT_FOUND', message: 'This leave was not found. Load the page again.' });
export const noSuchPerson = () => new NotFoundException({ code: 'NOT_FOUND', message: 'This person was not found. Load the page again.' });
export const ownDaysUntilToday = () => hrRefusal('OWN_RECORD', 'You can plan your own leave only from tomorrow on. The days up to today are for the Owner.');
export const typeNotOffered = () => conflict('TYPE_NOT_OFFERED', 'This leave type is not offered any more. Choose another one.', { field: 'typeId' });

type Shared = { requestId: string; date: string };
/** The same refusals, about somebody else and to the person themself. */
export type Words = { typeNotTheirs: () => ConflictException; notWorkingThen: (day: Date) => ConflictException; overlaps: (day: Date, shared: Shared, other: { isWaiting: boolean; isPermission?: boolean }) => ConflictException };
const whatOf = ({ isPermission }: { isPermission?: boolean }) => (isPermission ? 'permission' : 'leave');
export const ABOUT_THEM: Words = {
  typeNotTheirs: () => conflict('TYPE_NOT_OFFERED', 'This leave type is not for them. Choose another one.'),
  notWorkingThen: (day) => conflict('NOT_WORKING_THEN', `They do not work here on ${inWords(day)}.`),
  overlaps: (day, shared, other) => conflict('OVERLAPS', other.isWaiting ? `They have asked for ${whatOf(other)} on ${inWords(day)} already. Decide that request first.` : `They have ${whatOf(other)} on ${inWords(day)} already.`, shared),
};
export const TO_THEM: Words = {
  typeNotTheirs: () => conflict('TYPE_NOT_OFFERED', 'This leave type is not offered to you. Choose another one.'),
  notWorkingThen: (day) => conflict('NOT_WORKING_THEN', `You do not work here on ${inWords(day)}.`),
  overlaps: (day, shared, other) => conflict('OVERLAPS', other.isWaiting ? `You have already asked for ${whatOf(other)} on ${inWords(day)}.` : `You have ${whatOf(other)} on ${inWords(day)} already.`, shared),
};
export const nothingToCount = () => conflict('NOTHING_TO_COUNT', 'These are all days off or holidays, so no leave is needed.');
export const notEnoughLeave = (paid: number, all: number) => conflict('NOT_ENOUGH_LEAVE', `Only ${paid} of these ${inDays(all)} can be paid. Choose fewer days, or leave without pay.`);
export const stillWaits = () => conflict('STILL_WAITS', 'Nobody has decided about this request yet. Approve or reject it first.');
/** To the person, about leave of theirs that has begun. */
export const askHr = () => conflict('ASK_HR', 'This leave has started or is over. Ask HR to change it.');
export const wasRejected = () => conflict('ALREADY_DECIDED', 'This request was rejected. Record new leave instead.');
export const alreadyCancelled = () => conflict('ALREADY_CANCELLED', 'This leave is cancelled already.');
export const hasClosedDays = (first: Date) => conflict('HAS_CLOSED_DAYS', `This leave has days before ${inWords(first)}, which can no longer change. Change its last day instead.`);
