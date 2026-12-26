import type { NoticeEmail } from '../../common/mail/design/notice';
import { APPROVAL_KINDS, type ApprovalKind } from '../attendance/waiting';

/** What HR and the Owner read about what waits in Approvals: how many of each kind, and never of whom. */
export type WaitingCounts = Record<ApprovalKind, number>;
/** `forOwner`: only what nobody in HR can decide. */
type Reader = { forOwner: boolean };

const WORDS: Record<ApprovalKind, [one: string, many: string]> = {
  CORRECTION: ['request for a correction', 'requests for a correction'],
  CHECK_IN: ['check-in to look at', 'check-ins to look at'],
  CHECK_OUT: ['automatic check-out to confirm', 'automatic check-outs to confirm'],
  DAY: ['day that is not complete', 'days that are not complete'],
  EXTRA_TIME: ['entry of extra time to confirm', 'entries of extra time to confirm'],
  HOLIDAY_WORK: ['choice for work on a holiday', 'choices for work on a holiday'],
  LEAVE: ['request for leave', 'requests for leave'],
  PERMISSION: ['request for permission', 'requests for permission'],
  AFTER_LOCK: ['change on a closed day', 'changes on closed days'],
  NEW_PHONE: ['new phone to approve', 'new phones to approve'],
  NOTICE: ['person who needs another way to check in', 'people who need another way to check in'],
};

export const countKinds = (lines: { kind: ApprovalKind }[]): WaitingCounts =>
  Object.fromEntries(APPROVAL_KINDS.map((kind) => [kind, lines.filter((line) => line.kind === kind).length])) as WaitingCounts;

const rowsOf = (counts: WaitingCounts) => APPROVAL_KINDS.filter((kind) => counts[kind]).map((kind) => `${counts[kind]} ${WORDS[kind][counts[kind] === 1 ? 0 : 1]}`);
const linkOf = ({ forOwner }: Reader) => (forOwner ? '/hr/approvals?for=owner' : '/hr/approvals');

export function waitingInApp(counts: WaitingCounts, reader: Reader): { title: string; message: string; link: string } {
  const rows = rowsOf(counts);
  const listed = rows.length > 1 ? `${rows.slice(0, -1).join(', ')} and ${rows[rows.length - 1]}` : rows[0];
  return { title: reader.forOwner ? 'Only you can decide this in HR' : 'Waiting for you in HR', message: `${listed}.`, link: linkOf(reader) };
}

/** `asksNow`: sent at once, because a request came that only the Owner can decide. The other email goes out once a day. */
export function waitingMail(counts: WaitingCounts, { companyName, origin, asksNow, ...reader }: Reader & { companyName: string; origin: string; asksNow: boolean }): NoticeEmail & { subject: string } {
  const title = asksNow ? 'A request in HR waits for you' : reader.forOwner ? 'Only you can decide this in HR' : 'This waits for you in HR';
  return {
    kind: 'account',
    subject: `${title} – ${companyName}`,
    title,
    paragraphs: [
      reader.forOwner ? 'This waits for a decision that only the Owner can make.' : 'This waits for a decision.',
      'To keep it private, this email has no names. You see them in Approvals.',
    ],
    list: rowsOf(counts),
    button: { label: 'Open Approvals', url: `${origin}${linkOf(reader)}` },
    workspaceName: companyName,
  };
}
