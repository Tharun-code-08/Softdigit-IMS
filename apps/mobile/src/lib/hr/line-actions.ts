import type { HrApproval } from '@/lib/hr/approval-line';
import { lineName, punchOf } from '@/lib/hr/approval-text';
import { timeOn } from '@/lib/hr/clock';
import { holidaySteps, type ExtraStep } from '@/lib/hr/extra-steps';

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
  /** Opens the window in which HR enters the times of the day. */
  | { do: 'TIMES'; label: string }
  /** Opens a window about extra time or work on a holiday. */
  | { do: 'EXTRA'; step: ExtraStep; label: string }
  /** Opens the page of the day, where it is settled. */
  | { do: 'DAY'; label: string }
  /** Opens the login of the person, where one changes how they check in. */
  | { do: 'LOGIN'; label: string }
  /** What it needs has no page in this app yet. */
  | { do: 'WEBSITE'; label: string };
/** `note`: why there is no button. The main button comes last. */
export type LineActions = { note: string | null; actions: LineAction[] };

const TEXT = {
  ownersTurn: 'Waits for the Owner',
  ownTime: 'Your own: somebody else decides',
  readOnly: 'Your workspace is read-only, so this cannot be answered.',
  readOnlyPhone: 'Your workspace is read-only, so this phone cannot be approved.',
};
const WEBSITE: LineAction = { do: 'WEBSITE', label: 'Open on the website' };
const OTHER_WAY: LineAction = { do: 'LOGIN', label: 'Choose another way' };
const OPEN_DAY: LineAction = { do: 'DAY', label: 'Open the day' };
/** Settled on the page of the day when they have no answer of their own. */
const ABOUT_A_DAY: ReadonlySet<string> = new Set(['CHECK_IN', 'CHECK_OUT', 'DAY', 'EXTRA_TIME', 'HOLIDAY_WORK', 'AFTER_LOCK']);

/** Of extra time and work on a holiday only the own lines are left to others, and anybody else who decides here can take them. */
export const isOwnTime = ({ kind, onlyOwner }: HrApproval) => onlyOwner && (kind === 'EXTRA_TIME' || kind === 'HOLIDAY_WORK');

const buttons = (...actions: LineAction[]): LineActions => ({ note: null, actions });

export function lineActions(line: HrApproval, { readOnly = false }: { /** The plan has ended. */ readOnly?: boolean } = {}): LineActions {
  const { kind, date, day, alone, onlyOwner, punchId, phone, permission, extra, holidayWork } = line;
  if (onlyOwner) return { note: isOwnTime(line) ? TEXT.ownTime : TEXT.ownersTurn, actions: [] };

  if (kind === 'NEW_PHONE' && phone) {
    const signOut: LineAction = { do: 'PHONE', step: 'sign-out', label: 'Sign out' };
    // The server still takes it after the plan has ended, as it shuts somebody out.
    return readOnly ? { note: TEXT.readOnlyPhone, actions: [signOut] } : buttons(signOut, { do: 'PHONE', step: 'approve', label: 'Approve' });
  }
  if (readOnly) return { note: TEXT.readOnly, actions: [] };

  if (kind === 'CORRECTION' || kind === 'LEAVE' || kind === 'PERMISSION') {
    const canOnlyReject = alone === 'TOO_OLD' || alone === 'MONTH_CLOSED';
    // Nobody says yes before they see what it takes. The window of leave reads that by itself.
    const isUnseen = kind === 'PERMISSION' && !permission;
    const reject: LineAction = { do: 'ANSWER', yes: false, label: 'Reject' };
    return canOnlyReject || isUnseen ? buttons(reject) : buttons(reject, { do: 'ANSWER', yes: true, label: 'Approve' });
  }

  if (kind === 'EXTRA_TIME' && extra) return buttons({ do: 'EXTRA', step: 'CONFIRM', label: 'Confirm extra time' });
  if (kind === 'HOLIDAY_WORK' && holidayWork) {
    const steps = holidaySteps(holidayWork);
    return steps.length > 0 ? buttons(...steps.map(({ step, label }): LineAction => ({ do: 'EXTRA', step, label }))) : buttons(OPEN_DAY);
  }

  // Who does not agree to the privacy notice cannot go on checking in by phone.
  if (kind === 'NOTICE') return buttons(OTHER_WAY);

  const punch = punchOf(line);
  if (kind === 'CHECK_IN' && punch && punchId) {
    // The server asks why somebody who was refused at the phone is accepted.
    return buttons({ do: 'ANSWER', yes: false, label: 'Reject' }, punch.state === 'REFUSED' ? { do: 'ANSWER', yes: true, label: 'Accept' } : { do: 'SEND', label: 'Accept' });
  }
  if (kind === 'CHECK_OUT' && date && day?.closedAt && alone !== 'TWO_TIMES') {
    return buttons({ do: 'TIMES', label: 'Enter time' }, { do: 'SEND', label: `Confirm ${timeOn(date, day.closedAt)}` });
  }
  return buttons(date && ABOUT_A_DAY.has(kind) ? OPEN_DAY : WEBSITE);
}

/** The button that most people press, drawn stronger than the others. Of double pay and another day off neither is. */
export const isMainAction = (action: LineAction): boolean =>
  action.do === 'SEND' || (action.do === 'ANSWER' && action.yes) || (action.do === 'PHONE' && action.step === 'approve') || (action.do === 'EXTRA' && action.step === 'CONFIRM');

/** What a screen reader says for a button, as there is one like it in every line. "Sign out" is about the phone, not the person. */
export const spokenLabel = (line: HrApproval, action: LineAction): string =>
  action.do === 'PHONE' ? `${action.label} the new phone of ${lineName(line)}` : `${action.label}: ${lineName(line)}`;

/** The page of the website that settles a line: the day of the person, or their login where the line has no day. */
export function websitePath({ employeeId, date }: Pick<HrApproval, 'employeeId' | 'date'>): string {
  const person = encodeURIComponent(employeeId);
  return date ? `/hr/approvals?open=${person}:${encodeURIComponent(date)}` : `/hr/employees/${person}?tab=login`;
}
