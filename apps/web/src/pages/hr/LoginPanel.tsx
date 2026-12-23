import { useState, type ReactNode } from 'react';
import { ConfirmDialog, QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useInviteStaff, useShowOneTimeCode, useStaffLogin, useStaffLoginAction, type OneTimeCode, type StaffLogin, type StaffLoginAction } from '@/hooks/use-staff-logins';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatRegionalDateTime } from '@/lib/format-money';
import { useAuthStore } from '@/store/authStore';
import { AppAccessBadge, PROBLEM_TEXT } from './app-access';
import { OneTimeCodeDialog } from './OneTimeCodeDialog';

/** What the state means for HR, in one or two sentences. */
function explain(login: StaffLogin): string {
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

/** The employee's login for the HR phone app. Shows only the steps that make sense now; the server checks each again. */
export function LoginPanel({ employeeId, name, canInvite }: { employeeId: string; name: string; canInvite: boolean }) {
  const login = useStaffLogin(employeeId);
  return (
    <QueryState query={login} what="login" rows={3} cols={2}>
      {(data) => <LoginDetails login={data} name={name} canInvite={canInvite} />}
    </QueryState>
  );
}

function LoginDetails({ login, name, canInvite }: { login: StaffLogin; name: string; canInvite: boolean }) {
  const isOwner = useAuthStore((s) => s.user?.role) === 'OWNER';
  const invite = useInviteStaff();
  const action = useStaffLoginAction(login.employeeId);
  const showCode = useShowOneTimeCode(login.employeeId);
  const [asking, setAsking] = useState<StaffLoginAction | null>(null);
  const [code, setCode] = useState<OneTimeCode | null>(null);
  const [gettingCode, setGettingCode] = useState(false);
  const { state, numberChanged } = login;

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
  const mayInvite = canInvite && login.working && inviteLabel && (state !== 'JOINED' || numberChanged);
  const mayShowCode = canInvite && isOwner && login.working && !numberChanged && (state === 'INVITED' || state === 'JOINED');
  const question = asking ? QUESTIONS[asking] : null;

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center gap-3 space-y-0 pb-3">
        <CardTitle className="text-base">Phone app login</CardTitle>
        <AppAccessBadge state={state} />
      </CardHeader>
      <CardContent className="space-y-4 text-sm" data-testid="login-panel">
        <p>{explain(login)}</p>
        <p><span className="text-muted-foreground">Mobile number: </span>{login.phone ?? 'none'}</p>
        {!login.working && (state === 'JOINED' || state === 'INVITED') ? <Notice>This employee has left, but the login is still open. {state === 'JOINED' ? 'Block it.' : 'Cancel the invitation.'}</Notice> : null}
        {numberChanged ? <Notice>The mobile number was changed. {state === 'JOINED' ? 'The login still belongs to the old number.' : 'The invitation still belongs to the old number.'}</Notice> : null}
        {state !== 'OTHER_LOGIN' && login.working ? login.problems.map((problem) => <Notice key={problem}>{PROBLEM_TEXT[problem]}</Notice>) : null}
        <div className="flex flex-wrap gap-2">
          {mayInvite ? <Button size="sm" onClick={() => void onInvite()} disabled={blocking} loading={invite.isPending} loadingLabel="Inviting…">{inviteLabel}</Button> : null}
          {mayShowCode ? <Button size="sm" variant="outline" onClick={() => void onCode()} loading={gettingCode} loadingLabel="Getting a code…">Show a one-time code</Button> : null}
          {state === 'INVITED' || state === 'EXPIRED' ? <Button size="sm" variant="outline" onClick={() => setAsking('cancel')}>Cancel invitation</Button> : null}
          {state === 'JOINED' ? <Button size="sm" variant="outline" onClick={() => setAsking('block')}>Block</Button> : null}
          {state === 'BLOCKED' && login.working ? <Button size="sm" onClick={() => setAsking('unblock')}>Unblock</Button> : null}
          {state === 'JOINED' || state === 'BLOCKED' ? <Button size="sm" variant="ghost" onClick={() => setAsking('reset')}>Reset login</Button> : null}
        </div>
      </CardContent>
      <ConfirmDialog
        open={!!question}
        onOpenChange={(open) => { if (!open && !action.isPending) setAsking(null); }}
        title={question?.title(name) ?? ''}
        description={question?.text}
        confirmLabel={question?.confirm}
        cancelLabel="Go back"
        variant={question?.destructive ? 'destructive' : 'default'}
        loading={action.isPending}
        onConfirm={() => void onConfirm()}
      />
      {code ? <OneTimeCodeDialog code={code} name={name} onClose={() => setCode(null)} /> : null}
    </Card>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">{children}</p>;
}
