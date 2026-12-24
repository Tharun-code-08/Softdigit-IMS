import { useState } from 'react';
import type { LastDay } from '@/hooks/use-employee-job';
import { useInviteStaff, useShowOneTimeCode, useStaffLogin, useStaffLoginAction, type OneTimeCode, type StaffLogin, type StaffLoginAction } from '@/hooks/use-staff-logins';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatRegionalDateTime } from '@/lib/format-money';
import { formatDay } from '../data/dates';
import { useHrCan } from '../door/use-hr-can';
import { dayOf } from '../job/job-text';
import { Badge, Banner, Button, Card, Note } from '../ui/basics';
import { Confirm } from '../ui/dialogs';
import { Loaded } from '../ui/page';
import { APP_ACCESS, PROBLEM_TEXT } from './app-access';
import { OneTimeCodeDialog } from './OneTimeCodeDialog';
import { PhonesPanel } from './PhonesPanel';

/** What the state means for HR, in one or two sentences. */
function explain(login: StaffLogin, lastDay: LastDay | null | undefined): string {
  switch (login.state) {
    case 'NOT_INVITED':
      return 'This person cannot sign in to the phone app yet.';
    case 'INVITED':
      return `Waiting for the first sign-in with this number. The invitation works until ${formatRegionalDateTime(login.expiresAt!)}.`;
    case 'EXPIRED':
      return `Nobody signed in before the invitation ended on ${formatRegionalDateTime(login.expiresAt!)}.`;
    case 'JOINED':
      return `Joined on ${formatRegionalDateTime(login.joinedAt!)}.${login.numberProven ? '' : ' The number is not proven yet: that happens at the first sign-in with an SMS code.'}`;
    case 'BLOCKED':
      if (lastDay?.loginClosedAt && !login.working) return `Closed on ${formatDay(dayOf(lastDay.loginClosedAt))}, after the last day. It opens again when the last day is taken back.`;
      return 'Signed out of this company everywhere, and cannot sign in until you unblock the login.';
    case 'OTHER_LOGIN':
      return 'This person uses a paid login of the company. It is managed on the Users page.';
  }
}

const QUESTIONS: Record<StaffLoginAction, { title: (name: string) => string; text: string; confirm: string; done: string; destructive?: boolean }> = {
  cancel: { title: (name) => `Cancel the invitation of ${name}?`, text: 'The number can no longer be used to join. You can invite this person again at any time.', confirm: 'Cancel invitation', done: 'Invitation cancelled' },
  block: { title: (name) => `Block ${name}?`, text: 'The person is signed out of your company on every phone and stays out until you unblock the login.', confirm: 'Block', done: 'Login blocked', destructive: true },
  unblock: { title: (name) => `Unblock ${name}?`, text: 'The person can sign in to your company again.', confirm: 'Unblock', done: 'Login unblocked' },
  reset: {
    title: (name) => `Reset the login of ${name}?`,
    text: 'Use this when the wrong person got the login. It is taken away from the employee. The employee record and its history stay, and the person can be invited afresh.',
    confirm: 'Reset login', done: 'Login reset', destructive: true,
  },
};

/** Somebody with a login of this company, so there may be phones. An invitation has none yet. */
const HAS_LOGIN = new Set<StaffLogin['state']>(['JOINED', 'BLOCKED', 'OTHER_LOGIN']);

type LoginPanelProps = {
  employeeId: string;
  name: string;
  canInvite: boolean;
  isOwn: boolean;
  isPayHidden: boolean;
  /** With job histories the login closes by itself after the last day. */
  lastDay?: LastDay | null;
};

/** The employee's login for the HR phone app, and the phones it is used on. Shows only the steps that make sense now; the server checks each again. */
export function LoginPanel({ employeeId, name, canInvite, isOwn, isPayHidden, lastDay }: LoginPanelProps) {
  const login = useStaffLogin(employeeId);
  return (
    <Loaded query={login}>
      {(data) => (
        <div className="flex flex-col gap-5">
          <LoginDetails login={data} name={name} canInvite={canInvite} isOwn={isOwn} isPayHidden={isPayHidden} lastDay={lastDay} />
          {HAS_LOGIN.has(data.state) && <PhonesPanel employeeId={employeeId} name={name} ownerApproves={isOwn || isPayHidden} />}
        </div>
      )}
    </Loaded>
  );
}

function LoginDetails({ login, name, canInvite, isOwn, isPayHidden, lastDay }: { login: StaffLogin } & Omit<LoginPanelProps, 'employeeId'>) {
  const can = useHrCan();
  const invite = useInviteStaff();
  const action = useStaffLoginAction(login.employeeId);
  const showCode = useShowOneTimeCode(login.employeeId);
  const [asking, setAsking] = useState<StaffLoginAction | null>(null);
  const [code, setCode] = useState<OneTimeCode | null>(null);
  const [gettingCode, setGettingCode] = useState(false);
  const { state, numberChanged } = login;
  /** The steps that open a login; for these two only the Owner does them. */
  const mayLetIn = !isOwn && !isPayHidden;

  async function onInvite() {
    try {
      const [result] = await invite.mutateAsync([login.employeeId]);
      if (result.result === 'NOT_INVITED') showActionError({ message: result.message });
      else showActionSuccess({ message: result.result === 'INVITED' ? 'Invited. Ask the person to install the app and sign in with this number.' : 'Number of the login updated' });
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not invite this person') });
    }
  }

  async function onConfirm() {
    if (!asking) return;
    try {
      await action.mutateAsync(asking);
      showActionSuccess({ message: QUESTIONS[asking].done });
      setAsking(null);
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'That did not go through') });
    }
  }

  async function onCode() {
    setGettingCode(true);
    try {
      setCode(await showCode());
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not show a code') });
    } finally {
      setGettingCode(false);
    }
  }

  const blocking = login.problems.some((problem) => problem !== 'BIRTH_DATE_MISSING');
  const inviteLabel = { NOT_INVITED: 'Invite to the phone app', INVITED: 'Invite again', EXPIRED: 'Invite again', JOINED: 'Update the number of the login' }[state as string];
  // Joined people are invited again only to correct a number nobody has proven.
  const mayInvite = canInvite && mayLetIn && login.working && inviteLabel && (state !== 'JOINED' || numberChanged);
  const mayShowCode = canInvite && mayLetIn && can.showCode && login.working && !numberChanged && (state === 'INVITED' || state === 'JOINED');
  const question = asking ? QUESTIONS[asking] : null;
  const hasLeft = !login.working && (state === 'JOINED' || state === 'INVITED');
  const sendsUntil = state === 'JOINED' ? lastDay?.loginSendsUntil : null;

  return (
    <Card className="p-5" data-testid="login-panel">
      <div className="flex flex-wrap items-center gap-3"><h2 className="hr-headline">Phone app login</h2><Badge status={APP_ACCESS[state]} /></div>
      <p className="hr-body mt-3">{explain(login, lastDay)}</p>
      <p className="hr-body mt-1"><span className="text-hr-muted">Mobile number: </span>{login.phone ?? 'none'}</p>
      <div className="mt-4 flex flex-col gap-3 empty:hidden">
        {hasLeft && (sendsUntil
          ? <Banner tone="info" title="This employee has left" message={`The login closes by itself after ${formatDay(sendsUntil)}. Until then the phone may send its last check-ins.`} />
          : <Banner tone="warning" title="This employee has left, but the login is still open" message={state === 'JOINED' ? 'Block it.' : 'Cancel the invitation.'} />)}
        {numberChanged && <Banner tone="warning" title="The mobile number was changed" message={state === 'JOINED' ? 'The login still belongs to the old number.' : 'The invitation still belongs to the old number.'} />}
        {state !== 'OTHER_LOGIN' && login.working && login.problems.map((problem) => <Banner key={problem} tone="warning" title={PROBLEM_TEXT[problem]} />)}
      </div>
      {!mayLetIn && state !== 'OTHER_LOGIN' && <div className="mt-4"><Note icon="lock">{isOwn ? 'This is your own login. Only the Owner can invite you, show a code, unblock or reset it.' : 'The pay of this person is hidden. Only the Owner can invite them, show a code or unblock the login.'}</Note></div>}
      <div className="mt-5 flex flex-wrap gap-3 empty:hidden">
        {mayInvite && <Button size="small" disabled={blocking} busy={invite.isPending && 'Inviting'} onClick={() => void onInvite()}>{inviteLabel}</Button>}
        {mayShowCode && <Button size="small" look="secondary" busy={gettingCode && 'Getting a code'} onClick={() => void onCode()}>Show a one-time code</Button>}
        {(state === 'INVITED' || state === 'EXPIRED') && <Button size="small" look="secondary" onClick={() => setAsking('cancel')}>Cancel invitation</Button>}
        {state === 'JOINED' && <Button size="small" look="secondary" onClick={() => setAsking('block')}>Block</Button>}
        {state === 'BLOCKED' && login.working && mayLetIn && <Button size="small" onClick={() => setAsking('unblock')}>Unblock</Button>}
        {(state === 'JOINED' || state === 'BLOCKED') && can.changePeople && !isOwn && <Button size="small" look="tertiary" onClick={() => setAsking('reset')}>Reset login</Button>}
      </div>
      {question && (
        <Confirm
          title={question.title(name)}
          confirmLabel={question.confirm}
          busyLabel="Working"
          cancelLabel="Go back"
          danger={question.destructive}
          busy={action.isPending}
          onClose={() => setAsking(null)}
          onConfirm={() => void onConfirm()}
        >
          <p className="hr-body">{question.text}</p>
        </Confirm>
      )}
      {code && <OneTimeCodeDialog code={code} name={name} onClose={() => setCode(null)} />}
    </Card>
  );
}
