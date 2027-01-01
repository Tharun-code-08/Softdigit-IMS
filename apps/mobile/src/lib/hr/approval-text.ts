import type { HrApprovalKind } from '@/lib/hr/approval-counts';
import type { AskedPermission, Decided, Decision, HrApproval } from '@/lib/hr/approval-line';
import type { AskedCorrection, Day } from '@/lib/hr/attendance-types';
import { stampText, timeOn } from '@/lib/hr/clock';
import { formatDay, monthName } from '@/lib/hr/dates';
import { faceProblem, handText, markText, placeText, punchName, REASON, reasonsOf, resultText, shiftText } from '@/lib/hr/day-text';
import { extraDecided, extraDetails, partText } from '@/lib/hr/extra-text';
import { noticeText, periodText, takenText } from '@/lib/hr/leave-text';
import { minutesText } from '@/lib/hr/permission-text';
import { SOMETHING_NEW, type StatusName } from '@/lib/hr/status-words';

/** Every word for what waits for HR. The website's features/hr/approvals/approval-text. */

export const KIND: Record<HrApprovalKind, { many: string; one: string }> = {
  CORRECTION: { many: 'Corrections', one: 'Correction' },
  CHECK_IN: { many: 'Check-ins', one: 'Check-in' },
  CHECK_OUT: { many: 'Check-outs', one: 'Check-out' },
  DAY: { many: 'Days', one: 'Day' },
  EXTRA_TIME: { many: 'Extra time', one: 'Extra time' },
  HOLIDAY_WORK: { many: 'Work on holidays', one: 'Work on a holiday' },
  LEAVE: { many: 'Leave', one: 'Leave' },
  PERMISSION: { many: 'Permission', one: 'Permission' },
  AFTER_LOCK: { many: 'After closing', one: 'After closing' },
  NEW_PHONE: { many: 'New phones', one: 'New phone' },
  NOTICE: { many: 'Privacy notice', one: 'Privacy notice' },
};
export const kindName = (kind: HrApprovalKind): string => KIND[kind]?.one ?? SOMETHING_NEW;

const DECISION: Record<Decision, StatusName> = {
  APPROVED: 'approved', REJECTED: 'rejected', ACCEPTED: 'accepted', CONFIRMED: 'confirmed', CORRECTED: 'corrected', KEPT: 'kept', SIGNED_OUT: 'phone-signed-out',
  DOUBLE_PAY: 'double-pay', OTHER_DAY: 'other-day-off',
};
export const decisionStatus = (decision: Decision): StatusName => DECISION[decision];

const first = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const inAndOut = (date: string, { checkIn, checkOut }: { checkIn: string | null; checkOut: string | null }) =>
  [checkIn && `in ${timeOn(date, checkIn)}`, checkOut && `out ${timeOn(date, checkOut)}`].filter(Boolean).join(', ');

/** "in 09:00, out 19:05". A time that is not asked for stays as it is. */
export const askedText = (date: string, { asked }: Pick<AskedCorrection, 'asked'>) => inAndOut(date, asked);

/** "in 09:02, closed automatically at 18:00", "no check-in, no check-out" */
export function recordedText(date: string, { checkIn, checkOut, closedAt }: AskedCorrection['recorded']): string {
  return [
    checkIn ? `in ${timeOn(date, checkIn)}` : 'no check-in',
    checkOut && `out ${timeOn(date, checkOut)}`,
    closedAt && `closed automatically at ${timeOn(date, closedAt)}`,
    !checkOut && !closedAt && 'no check-out',
  ].filter(Boolean).join(', ');
}

/** What counts now, when that is no longer what the person saw: the phone sent something later, the day was closed, or HR changed it. */
function nowText(date: string, recorded: AskedCorrection['recorded'], day: Day): string | null {
  const { corrected } = day;
  if (!corrected && (['checkIn', 'checkOut', 'closedAt'] as const).every((key) => day[key] === recorded[key])) return null;
  const byHand = corrected?.result ? `. HR has set the result: ${handText(corrected.result)}` : corrected ? ', corrected by HR' : '';
  return `Now: ${recordedText(date, day)}${byHand}`;
}

/** 1st, 2nd, 3rd, 4th, 11th */
export function countText(count: number): string {
  const end = count % 100 > 10 && count % 100 < 14 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[count % 10] ?? 'th';
  return `${count}${end}`;
}

/** The check-in or check-out that a line is about. */
export const punchOf = ({ day, punchId }: Pick<HrApproval, 'day' | 'punchId'>) => day?.punches.find(({ id }) => id === punchId);

const phoneName = (phone: { name: string | null }) => phone.name || 'Phone without a name';

/** "16:00 to 18:30: 2 h 30 min, 30 min unpaid" */
const awayText = ({ from, to, minutes, unpaidMinutes }: AskedPermission) => `${from} to ${to}: ${minutesText(minutes, unpaidMinutes)}`;

/** What HR has to know to decide, in up to five short lines. */
export function detailsOf(line: HrApproval): string[] {
  const told = extraDetails(line);
  if (told) return told;
  const { kind, date, day, request, leave, permission, phone, alone, forgotten } = line;
  if (phone) {
    return [`New: ${phoneName(phone)}, first used ${stampText(phone.firstSeenAt)}`, phone.old ? `Old: ${phoneName(phone.old)}` : 'No other phone in use'];
  }
  if (kind === 'NOTICE') return ['Does not agree to the privacy notice', 'Checks in by phone'];
  if (leave) {
    const { balance, noticeUntil } = leave;
    return [
      `${leave.type.name}, ${periodText(leave)}`,
      `Takes ${takenText(leave)}${balance ? `. Balance: ${balance.now} now, ${balance.after} after` : ''}`,
      ...(noticeUntil ? [noticeText(noticeUntil)] : []),
      `“${leave.reason}”`,
    ];
  }
  if (permission) {
    const { used, perMonth, noticeUntil } = permission;
    return [awayText(permission), `Used this month: ${used} of ${perMonth}`, ...(noticeUntil ? [noticeText(noticeUntil)] : []), `“${permission.reason}”`];
  }
  if (!date) return [];
  if (request) {
    const now = day && nowText(date, request.recorded, day);
    return [
      `Asks for: ${askedText(date, request)}`,
      `${now ? 'Recorded when they asked' : 'Recorded'}: ${recordedText(date, request.recorded)}`,
      ...(now ? [now] : []),
      ...(alone === 'MONTH_CLOSED' ? ['The month of this day is closed. Open it again to approve this, or change the paid day where it is paid. Or reject it.'] : day ? [`Shift: ${shiftText(day)}`] : ['This day is too old to change, so the request can only be rejected.']),
      `“${request.reason}”`,
    ];
  }
  if (!day) return [];
  if (kind === 'AFTER_LOCK') return ['Something came or changed after the month was closed', `Closed as: ${resultText(day)}`];
  if (kind === 'CHECK_IN') {
    const punch = punchOf(line);
    if (!punch) return [];
    return [
      `${first(punchName(punch))} ${timeOn(date, punch.time)}. ${placeText(punch)}`,
      punch.marks.map(markText).join(', '),
      punch.state === 'REFUSED' ? `${faceProblem(punch) ? `Held back: ${faceProblem(punch)}` : 'Refused at the phone'}. It counts only if you accept it.` : '',
    ].filter(Boolean);
  }
  if (kind === 'CHECK_OUT' && day.closedAt) {
    return [
      `Closed automatically at ${timeOn(date, day.closedAt)}`,
      day.checkOut ? `A check-out came at ${timeOn(date, day.checkOut)}. Choose one of the two times.` : '',
      forgotten > 0 ? `${countText(forgotten)} forgotten check-out in ${monthName(Number(date.slice(5, 7)))}${alone === 'FORGOTTEN_OFTEN' ? ', so decide it by itself' : ''}` : '',
    ].filter(Boolean);
  }
  const [reason] = reasonsOf(day);
  // A day without a shift, a day off and a holiday have the same words for both.
  return [[...new Set([resultText(day), shiftText(day)])].join('. '), ...(reason ? [REASON[reason]] : [])];
}

/** What was decided, in up to three short lines. */
export function decidedDetails(line: Decided): string[] {
  const told = extraDecided(line);
  if (told) return told;
  const { kind, date, request, leave, permission, punch, times, result, phoneName: phone, comment } = line;
  const said = comment ? [kind === 'CORRECTION' || kind === 'LEAVE' || kind === 'PERMISSION' ? `Answer: “${comment}”` : `“${comment}”`] : [];
  if (kind === 'NEW_PHONE') return [phone ?? 'The name of the phone is not known', ...said];
  if (leave) return [`${leave.type.name}, ${periodText(leave)}: ${takenText(leave)}`, `“${leave.reason}”`, ...said];
  if (permission) return [awayText(permission), `“${permission.reason}”`, ...said];
  if (!date) return said;
  if (request) return [...(times ? [`Times kept: ${inAndOut(date, times)}`] : []), `Asked for: ${askedText(date, request)}`, `“${request.reason}”`, ...said];
  if (punch) return [`${first(punchName(punch))} ${timeOn(date, punch.time)}`, ...said];
  if (kind === 'CHECK_OUT' && times?.checkOut) return [`End of the work: ${timeOn(date, times.checkOut)}`, ...said];
  if (times) return [`Times entered: ${inAndOut(date, times)}`, ...said];
  if (result) return [`Result set to: ${handText(result)}`, ...said];
  return said;
}

/** For labels: "Asha Rao, Tue 22 Dec 2026", of leave the whole period, and only the name for a phone or the privacy notice. A day can have many check-ins, so one has its time: "…, check-in at 08:55". Extra time of a Saturday can be that of the day or of the week. */
export function lineName(line: HrApproval): string {
  const { name, date, kind, leave, extra } = line;
  if (leave) return `${name}, ${periodText(leave)}`;
  const punch = kind === 'CHECK_IN' && punchOf(line);
  return [name, date && formatDay(date), date && punch && `${punchName(punch)} at ${timeOn(date, punch.time)}`, extra && partText(extra.part)].filter(Boolean).join(', ');
}
