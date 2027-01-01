import type { HrApproval } from '@/lib/hr/approval-line';
import { lineName, punchOf } from '@/lib/hr/approval-text';
import { timeOn } from '@/lib/hr/clock';

/**
 * The buttons of a line, by its kind and its limits. The server has the same limits and refuses what is not possible. The
 * website's features/hr/approvals/WaitingList.
 */
export type PhoneStep = 'approve' | 'sign-out';
export type LineAction =
  /** Opens the window that says what follows, and takes the reason. */
  | { do: 'ANSWER'; yes: boolean; label: string }
  /** Sends the yes at once. */
  | { do: 'SEND'; label: string }
  | { do: 'PHONE'; step: PhoneStep; label: string }
  /** What it needs has no window in this app yet. */
  | { do: 'WEBSITE'; label: string };
/** `note`: why there is no button, or what the button to the website is for. The main button comes last. */
export type LineActions = { note: string | null; actions: LineAction[] };

const TEXT = {
  ownersTurn: 'Waits for the Owner',
  ownTime: 'Your own: somebody else decides',
  readOnly: 'Your workspace is read-only, so this cannot be answered.',
  otherTime: 'To enter another time, use the website.',
};
const WEBSITE: LineAction = { do: 'WEBSITE', label: 'Open on the website' };

/** Of extra time and work on a holiday only the own lines are left to others, and anybody else who decides here can take them. */
const isOwnTime = ({ kind, onlyOwner }: HrApproval) => onlyOwner && (kind === 'EXTRA_TIME' || kind === 'HOLIDAY_WORK');

const buttons = (...actions: LineAction[]): LineActions => ({ note: null, actions });

export function lineActions(line: HrApproval, { readOnly = false }: { /** The plan has ended. */ readOnly?: boolean } = {}): LineActions {
  const { kind, date, day, alone, onlyOwner, punchId, phone, permission } = line;
  if (onlyOwner) return { note: isOwnTime(line) ? TEXT.ownTime : TEXT.ownersTurn, actions: [] };
  if (readOnly) return { note: TEXT.readOnly, actions: [] };

  if (kind === 'NEW_PHONE' && phone) return buttons({ do: 'PHONE', step: 'sign-out', label: 'Sign out' }, { do: 'PHONE', step: 'approve', label: 'Approve' });

  if (kind === 'CORRECTION' || kind === 'LEAVE' || kind === 'PERMISSION') {
    const canOnlyReject = alone === 'TOO_OLD' || alone === 'MONTH_CLOSED';
    // Nobody says yes before they see what it takes. The window of leave reads that by itself.
    const isUnseen = kind === 'PERMISSION' && !permission;
    const reject: LineAction = { do: 'ANSWER', yes: false, label: 'Reject' };
    return canOnlyReject || isUnseen ? buttons(reject) : buttons(reject, { do: 'ANSWER', yes: true, label: 'Approve' });
  }

  const punch = punchOf(line);
  if (kind === 'CHECK_IN' && punch && punchId) {
    // The server asks why somebody who was refused at the phone is accepted.
    return buttons({ do: 'ANSWER', yes: false, label: 'Reject' }, punch.state === 'REFUSED' ? { do: 'ANSWER', yes: true, label: 'Accept' } : { do: 'SEND', label: 'Accept' });
  }

  if (kind === 'CHECK_OUT' && date && day?.closedAt && alone !== 'TWO_TIMES') {
    return { note: TEXT.otherTime, actions: [WEBSITE, { do: 'SEND', label: `Confirm ${timeOn(date, day.closedAt)}` }] };
  }
  return buttons(WEBSITE);
}

/** What a screen reader says for a button, as there is one like it in every line. "Sign out" is about the phone, not the person. */
export const spokenLabel = (line: HrApproval, action: LineAction): string =>
  action.do === 'PHONE' ? `${action.label} the new phone of ${lineName(line)}` : `${action.label}: ${lineName(line)}`;

/** The page of the website that settles a line: the day of the person, or their login where the line has no day. */
export function websitePath({ employeeId, date }: Pick<HrApproval, 'employeeId' | 'date'>): string {
  const person = encodeURIComponent(employeeId);
  return date ? `/hr/approvals?open=${person}:${encodeURIComponent(date)}` : `/hr/employees/${person}?tab=login`;
}
