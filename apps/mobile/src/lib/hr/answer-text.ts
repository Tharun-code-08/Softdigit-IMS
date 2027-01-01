import type { Answered } from '@/lib/hr/answer-request';
import type { HrApproval } from '@/lib/hr/approval-line';
import { punchOf } from '@/lib/hr/approval-text';
import { stampText } from '@/lib/hr/clock';
import { monthDayText, punchName } from '@/lib/hr/day-text';
import { countText, datesText, daysText, deciderText, noticeText, periodText, STATUS_WORD } from '@/lib/hr/leave-text';
import type { Decider, LeaveDetail } from '@/lib/hr/leave-types';
import type { PhoneStep } from '@/lib/hr/line-actions';

/** The words of the windows that answer a line: the website's AnswerDialog, LeaveAnswerDialog and PhoneConfirm. */

/** "request", "check-in". The kind CHECK_IN also has check-outs that HR has to look at. */
function thing(line: HrApproval): string {
  if (line.kind !== 'CHECK_IN') return 'request';
  const punch = punchOf(line);
  return punch ? punchName(punch) : 'check-in';
}

const verbOf = ({ kind }: HrApproval, yes: boolean) => (!yes ? { label: 'Reject', done: 'rejected' } : kind === 'CHECK_IN' ? { label: 'Accept', done: 'accepted' } : { label: 'Approve', done: 'approved' });

function whatFollows({ kind }: HrApproval, yes: boolean): string {
  if (kind === 'CORRECTION') return yes ? 'Then the times they ask for count, and the day is worked out again with them.' : 'Then the day stays as it is.';
  if (kind === 'PERMISSION') return yes ? 'Then the time they are away counts as permission, as far as they were really away.' : 'Then time away counts as late, early or missed.';
  return yes ? 'Then it counts, and the day is worked out again with it.' : 'Then it no longer counts, and the day is worked out again without it. It stays on record.';
}

/** A result by hand takes the pay, whatever the times are. */
const hasHandResult = ({ kind, day }: HrApproval, yes: boolean) => (kind === 'CHECK_IN' || (kind === 'CORRECTION' && yes)) && !!day?.corrected?.result;

export type AnswerWords = {
  title: string;
  label: string;
  follows: string;
  /** HR has set the result of this day by hand. */
  warning: string | null;
  /** Null: nothing is asked for. */
  field: { label: string; hint: string; required: boolean } | null;
};

/** The window for a correction, permission or a check-in. */
export function answerWords(line: HrApproval, yes: boolean): AnswerWords {
  const { label } = verbOf(line, yes);
  const isCheckIn = line.kind === 'CHECK_IN';
  // The server asks for one when somebody was refused at the phone at first.
  const required = !yes || (isCheckIn && punchOf(line)?.state === 'REFUSED');
  return {
    title: `${label} this ${thing(line)}?`,
    label,
    follows: whatFollows(line, yes),
    warning: hasHandResult(line, yes) ? 'HR has set the result of this day. That result stays until somebody undoes it, whatever the times are.' : null,
    field: !required && isCheckIn ? null : {
      label: required ? 'Reason' : 'Answer',
      hint: !required ? 'Not required. The person can read it.' : yes ? 'Required. It stands in the change history.' : 'Required. The person can read it.',
      required,
    },
  };
}

/** HR can decide before a manager has answered. Null when nobody else has it. */
export const inPlaceText = (waitingFor: Decider | null): string | null => (waitingFor?.as === 'MANAGER' ? `You decide in place of ${deciderText(waitingFor)}, who is told.` : null);

/** "The request is approved. Present, in 08:58, out 19:05, worked 9 h 7 min" */
export const answerDone = (line: HrApproval, yes: boolean, { after }: Pick<Answered, 'after'>) =>
  [`The ${thing(line)} is ${verbOf(line, yes).done}`, line.kind === 'CORRECTION' && yes && after && monthDayText(after)].filter(Boolean).join('. ');

/** After the times a person asked for, the day can still wait for something else. */
export const stillWaits = (line: HrApproval, yes: boolean, { after }: Pick<Answered, 'after'>) => line.kind === 'CORRECTION' && yes && after?.waiting === true;
export const STILL_WAITS = 'The day still waits for HR. The times are entered, but they do not settle the day. The day itself says why.';

export const LEAVE_FIELD = {
  yes: { label: 'Answer', hint: 'Not required. The person can read it.', required: false },
  no: { label: 'Reason', hint: 'Required. The person can read it.', required: true },
};

/** What somebody has to know to decide about leave. The first line is the heading. */
export function leaveFacts({ type, from, count, reason, noticeUntil, away, past }: LeaveDetail, yearStart: number): string[] {
  return [
    type.name,
    count && countText(count, { type: 'Balance', from, yearStart }),
    noticeUntil && noticeText(noticeUntil),
    away.length > 0 && `Also on leave in this shop: ${away.map((one) => `${one.name} (${datesText(one.dates)})`).join(', ')}.`,
    past.length > 0 && `Earlier leave: ${past.map((one) => `${one.type.shortName}, ${periodText(one)} (${one.status === 'APPROVED' ? daysText(one.days) : STATUS_WORD[one.status]})`).join('; ')}.`,
    `“${reason}”`,
  ].filter((text) => typeof text === 'string');
}

export function leaveFollows({ waitingFor }: Pick<LeaveDetail, 'waitingFor'>, yes: boolean): string {
  return [yes ? 'Then these days count as leave, in Attendance and in the balance.' : 'Then these days stay as they are, and nothing is taken from the balance.', inPlaceText(waitingFor)].filter(Boolean).join(' ');
}

/** For the middle of a sentence. An app that does not tell its phone's name leaves it empty. */
const called = (phone: { name: string | null }) => (phone.name ? `“${phone.name}”` : 'the phone without a name');

/** The question before a phone is approved or signed out. Two phones of one model have the same name: the day tells them apart. */
export function phoneQuestion({ name, phone }: Pick<HrApproval, 'name' | 'phone'>, step: PhoneStep): { title: string; message: string; label: string; done: string } | null {
  if (!phone) return null;
  const which = `${name}, first used ${stampText(phone.firstSeenAt)}.`;
  if (step === 'approve') {
    const old = phone.old ? ` The old phone, ${called(phone.old)}, is signed out of the HR app in your company.` : '';
    return { title: `Approve ${called(phone)}?`, message: `${which}\n\nThis becomes the phone of ${name}.${old}`, label: 'Approve', done: 'Phone approved' };
  }
  return {
    title: `Sign out ${called(phone)}?`,
    message: `${which}\n\nOnly this phone is signed out of the HR app in your company. Other phones and the website stay signed in. If somebody signs in on it again, it waits for approval.`,
    label: 'Sign out', done: 'Phone signed out',
  };
}
