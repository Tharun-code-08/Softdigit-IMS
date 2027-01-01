import { stampText } from '@/lib/hr/clock';
import { formatDay } from '@/lib/hr/dates';
import { dayOf } from '@/lib/hr/job-text';
import type { LastDay } from '@/lib/hr/job-types';
import type { InviteResult, StaffLogin, StaffLoginAction, StaffLoginProblem, StaffLoginState, StaffPhone } from '@/lib/hr/login-types';
import { people } from '@/lib/hr/payroll-format';
import type { StatusName } from '@/lib/hr/status-words';

/** The words of a login of the phone app and its phones: the website's features/hr/employees, app-access, LoginPanel, InviteDialog and PhonesPanel. */

export const APP_ACCESS: Record<StaffLoginState, StatusName> = {
  NOT_INVITED: 'not-invited',
  INVITED: 'invited',
  EXPIRED: 'invitation-ended',
  JOINED: 'using',
  BLOCKED: 'blocked',
  OTHER_LOGIN: 'other-login',
};

export const PROBLEM_TEXT: Record<StaffLoginProblem, string> = {
  NUMBER_MISSING: 'There is no mobile number. Add it first.',
  NUMBER_WRONG: 'The mobile number is not a valid Indian mobile number.',
  NUMBER_USED_TWICE: 'Another employee has the same mobile number. One number opens one login.',
  BIRTH_DATE_MISSING: 'The date of birth is missing. The app works without it, but the registers need it.',
};

const stamp = (instant: string | null) => (instant ? stampText(instant) : 'an unknown day');

/** What the state means for HR, in one or two sentences. */
export function explainLogin(login: StaffLogin, lastDay: LastDay | null | undefined): string {
  switch (login.state) {
    case 'NOT_INVITED':
      return 'This person cannot sign in to the phone app yet.';
    case 'INVITED':
      return `Waiting for the first sign-in with this number. The invitation works until ${stamp(login.expiresAt)}.`;
    case 'EXPIRED':
      return `Nobody signed in before the invitation ended on ${stamp(login.expiresAt)}.`;
    case 'JOINED':
      return `Joined on ${stamp(login.joinedAt)}.${login.numberProven ? '' : ' The number is not proven yet: that happens at the first sign-in with an SMS code.'}`;
    case 'BLOCKED':
      if (lastDay?.loginClosedAt && !login.working) return `Closed on ${formatDay(dayOf(lastDay.loginClosedAt))}, after the last day. It opens again when the last day is taken back.`;
      return 'Signed out of this company everywhere, and cannot sign in until you unblock the login.';
    case 'OTHER_LOGIN':
      return 'This person uses a paid login of the company. It is managed on the Users page.';
  }
}

/** The question before a login is changed. `title` goes round the name. */
export const LOGIN_QUESTIONS: Record<StaffLoginAction, { title: [string, string]; text: string; confirm: string; done: string; danger?: true }> = {
  cancel: { title: ['Cancel the invitation of ', '?'], text: 'The number can no longer be used to join. You can invite this person again at any time.', confirm: 'Cancel invitation', done: 'Invitation cancelled' },
  block: { title: ['Block ', '?'], text: 'The person is signed out of your company on every phone and stays out until you unblock the login.', confirm: 'Block', done: 'Login blocked', danger: true },
  unblock: { title: ['Unblock ', '?'], text: 'The person can sign in to your company again.', confirm: 'Unblock', done: 'Login unblocked' },
  reset: {
    title: ['Reset the login of ', '?'],
    text: 'Use this when the wrong person got the login. It is taken away from the employee. The employee record and its history stay, and the person can be invited afresh.',
    confirm: 'Reset login', done: 'Login reset', danger: true,
  },
};

export const INVITE_LABEL: Partial<Record<StaffLoginState, string>> = { NOT_INVITED: 'Invite to the phone app', INVITED: 'Invite again', EXPIRED: 'Invite again', JOINED: 'Update the number of the login' };

/** Who asks, and about whom. */
export type LoginFor = {
  /** The company invites people to the phone app. */
  canInvite: boolean;
  isOwn: boolean;
  isPayHidden: boolean;
  changePeople: boolean;
  showCode: boolean;
  /** The plan has ended. Somebody can still be shut out then. */
  readOnly: boolean;
};

/** The steps that make sense now. The server checks each again. */
export function loginSteps({ state, working, numberChanged, problems }: StaffLogin, { canInvite, isOwn, isPayHidden, changePeople, showCode, readOnly }: LoginFor) {
  const mayLetIn = !isOwn && !isPayHidden && !readOnly;
  const isOpen = state === 'INVITED' || state === 'JOINED';
  return {
    // Joined people are invited again only to correct a number nobody has proven.
    invite: canInvite && mayLetIn && working && INVITE_LABEL[state] !== undefined && (state !== 'JOINED' || numberChanged),
    /** Something has to be put right before the invitation. */
    isInviteBlocked: problems.some((problem) => problem !== 'BIRTH_DATE_MISSING'),
    code: canInvite && mayLetIn && showCode && working && !numberChanged && isOpen,
    cancel: !readOnly && (state === 'INVITED' || state === 'EXPIRED'),
    block: state === 'JOINED',
    unblock: state === 'BLOCKED' && working && mayLetIn,
    reset: !readOnly && (state === 'JOINED' || state === 'BLOCKED') && changePeople && !isOwn,
  };
}

/** What HR has to know before doing something about the login, the most urgent first. */
export function loginWarnings({ state, working, numberChanged, problems }: StaffLogin, lastDay: LastDay | null | undefined): { tone: 'info' | 'warning'; text: string }[] {
  const warning = (text: string) => ({ tone: 'warning' as const, text });
  const hasLeft = !working && (state === 'JOINED' || state === 'INVITED');
  const sendsUntil = state === 'JOINED' ? lastDay?.loginSendsUntil : null;
  return [
    ...(!hasLeft ? [] : sendsUntil
      ? [{ tone: 'info' as const, text: `This employee has left. The login closes by itself after ${formatDay(sendsUntil)}. Until then the phone may send its last check-ins.` }]
      : [warning(`This employee has left, but the login is still open. ${state === 'JOINED' ? 'Block it.' : 'Cancel the invitation.'}`)]),
    ...(numberChanged ? [warning(`The mobile number was changed. ${state === 'JOINED' ? 'The login still belongs to the old number.' : 'The invitation still belongs to the old number.'}`)] : []),
    ...(state !== 'OTHER_LOGIN' && working ? problems.map((problem) => warning(PROBLEM_TEXT[problem])) : []),
  ];
}

export const OWN_LOGIN = 'This is your own login. Only the Owner can invite you, show a code, unblock or reset it.';
export const HIDDEN_LOGIN = 'The pay of this person is hidden. Only the Owner can invite them, show a code or unblock the login.';
export const INVITED_ONE = 'Invited. Ask the person to install the app and sign in with this number.';
export const NUMBER_UPDATED = 'Number of the login updated';
/** For whoever has left the page before the code came. */
export const CODE_NOT_SHOWN = 'The one-time code was not shown, because another page was open. Go back and show a new one.';
export const NO_MESSAGE_SENT = 'No text message is sent yet, so please tell them.';

/** After an invitation, one line for each person who was not invited. */
export function invitedOutcome(asked: readonly { id: string; name: string }[], results: readonly InviteResult[]): { title: string; text: string; notInvited: string | null; refused: { id: string; name: string; why: string }[] } {
  const refused = results.flatMap((one) => (one.result === 'NOT_INVITED' ? [{ id: one.employeeId, name: asked.find(({ id }) => id === one.employeeId)?.name ?? 'Employee', why: one.message }] : []));
  const invited = results.length - refused.length;
  return {
    title: `Invited: ${people(invited)}`,
    text: invited ? 'Ask them to install the app and sign in with their mobile number within 72 hours.' : 'Nobody was invited. The reasons are below.',
    notInvited: refused.length ? `Not invited: ${people(refused.length)}` : null,
    refused,
  };
}

/**
 * Whether the page says anything about the login. While inviting is switched off there is still one that is open, so that HR
 * can block it, and the phones of a paid login, which is managed elsewhere. `isUnknown`: it could not be read.
 */
export const showsLogin = ({ canInvite, state, isUnknown, hasPaidPhones }: { canInvite: boolean; state: StaffLoginState | undefined; isUnknown: boolean; hasPaidPhones: boolean }): boolean =>
  canInvite || isUnknown || hasPaidPhones || (state !== undefined && state !== 'NOT_INVITED' && state !== 'OTHER_LOGIN');

/** Somebody with a login of this company, so there may be phones. An invitation has none yet. */
export const hasPhones = (state: StaffLoginState) => state === 'JOINED' || state === 'BLOCKED' || state === 'OTHER_LOGIN';
export const signedOutLast = (phones: readonly StaffPhone[]) => [...phones.filter((p) => p.state !== 'REMOVED'), ...phones.filter((p) => p.state === 'REMOVED')];
export function phoneStatus({ state }: Pick<StaffPhone, 'state'>, mayApprove: boolean): StatusName {
  if (state === 'APPROVED') return 'phone-in-use';
  if (state === 'REMOVED') return 'phone-signed-out';
  return mayApprove ? 'phone-waiting' : 'waiting';
}
export const NO_PHONE = 'No phone yet. A phone is listed here once the person has used the HR app on it.';
/** Said under a phone that waits. `ownerApproves`: about this person only the Owner decides. */
export const approvalText = (name: string, { mayApprove, ownerApproves, hasHrRole }: { mayApprove: boolean; ownerApproves: boolean; hasHrRole: boolean }) =>
  mayApprove ? `Approve it if ${name} uses this phone now.` : ownerApproves ? 'The Owner approves this phone.' : hasHrRole ? 'The Owner or HR approves a new phone.' : 'The Owner approves a new phone.';

/** "9:05" */
export const codeTimeText = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
