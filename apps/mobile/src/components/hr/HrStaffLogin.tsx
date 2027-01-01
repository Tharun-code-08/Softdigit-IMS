import { useState } from 'react';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrActionSheet } from '@/components/hr/HrActionSheet';
import { HrOneTimeCodeSheet, type ShownCode } from '@/components/hr/HrOneTimeCodeSheet';
import { HrButtons, HrLocked, HrNotUpToDate, HrSection, HrStatus, HrText } from '@/components/hr/HrParts';
import { HrRefusalSheet } from '@/components/hr/HrRefusalSheet';
import { HrSheetText } from '@/components/hr/HrSheet';
import { HrStaffPhones } from '@/components/hr/HrStaffPhones';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSender } from '@/hooks/use-hr-answers';
import { STAFF_CHANGED } from '@/hooks/use-hr-employees';
import { loginPath, useStaffLogin } from '@/hooks/use-hr-logins';
import { useHrRefusals } from '@/hooks/use-hr-refusals';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { getApiErrorMessage } from '@/lib/api-error';
import type { Employee } from '@/lib/hr/employee-types';
import type { LastDay } from '@/lib/hr/job-types';
import { APP_ACCESS, CODE_NOT_SHOWN, explainLogin, hasPhones, HIDDEN_LOGIN, INVITE_LABEL, INVITED_ONE, LOGIN_QUESTIONS, loginSteps, loginWarnings, NUMBER_UPDATED, OWN_LOGIN } from '@/lib/hr/login-text';
import type { InviteResult, OneTimeCode, StaffLoginAction } from '@/lib/hr/login-types';
import { saveProblem } from '@/lib/hr/save-problem';

/** Long enough to read why there is no code. */
const WHY_MS = 6_000;

type Props = {
  employee: Employee;
  /** The company invites people to the phone app. */
  canInvite: boolean;
  isOwn: boolean;
  isPayHidden: boolean;
  /** With job histories the login closes by itself after the last day. */
  lastDay: LastDay | null | undefined;
};

/** The login of one person for the HR phone app, and the phones it is used on. Shows only the steps that make sense now. The website's LoginPanel. */
export function HrStaffLogin({ employee, canInvite, isOwn, isPayHidden, lastDay }: Props) {
  const { id, name } = employee;
  const { changePeople, showCode } = useHrRights();
  const readOnly = useReadOnlyPlan();
  const query = useStaffLogin(id);
  const sender = useHrSender(STAFF_CHANGED);
  const screenOpen = useScreenOpen();
  const { refusal, refuse, next } = useHrRefusals('Login and phones');
  const [asking, setAsking] = useState<StaffLoginAction | null>(null);
  const [code, setCode] = useState<ShownCode | null>(null);
  const [getting, setGetting] = useState<'INVITE' | 'CODE' | null>(null);
  const { data: login } = query;
  if (!login) return query.isError ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load the login.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />;

  const { state, phone } = login;
  const may = loginSteps(login, { canInvite, isOwn, isPayHidden, changePeople, showCode, readOnly });
  const inviteLabel = INVITE_LABEL[state];
  const question = asking ? LOGIN_QUESTIONS[asking] : null;

  /** Sends what is done without a window. Its refusal gets one. */
  async function run<T>(what: 'INVITE' | 'CODE', path: string, body: object | undefined, then: (answer: T) => void) {
    setGetting(what);
    try {
      const sent = await sender.send<T>([id], { path, body });
      if (sent) then(sent.data);
    } catch (error) {
      refuse(name, saveProblem(error).window);
    } finally {
      setGetting(null);
    }
  }
  const invite = () =>
    run<{ results: InviteResult[] }>('INVITE', '/staff-logins/invite', { employeeIds: [id] }, ({ results: [result] }) => {
      if (result?.result === 'NOT_INVITED') refuse(name, result.message);
      else showToast(result?.result === 'NUMBER_UPDATED' ? NUMBER_UPDATED : INVITED_ONE);
    });
  const getCode = () =>
    run<OneTimeCode>('CODE', loginPath(id, 'code'), undefined, (answer) => {
      // It can take a while: a code never opens over another page.
      if (screenOpen()) setCode({ code: answer, until: Date.now() + answer.validForSeconds * 1000 });
      else showToast(CODE_NOT_SHOWN, 'info', WHY_MS);
    });
  const ask = (step: StaffLoginAction, variant: 'primary' | 'secondary' = 'secondary') => (
    <Button label={LOGIN_QUESTIONS[step].confirm} variant={variant} size="sm" fullWidth={false} disabled={sender.busy} onPress={() => setAsking(step)} />
  );

  return (
    <>
      <HrNotUpToDate query={query} />
      <HrSection title="Phone app login">
        <HrStatus status={APP_ACCESS[state]} />
        <HrText>{explainLogin(login, lastDay)}</HrText>
        <DetailField label="Mobile number" value={phone ?? 'None'} />
        {loginWarnings(login, lastDay).map(({ tone, text }) => <HrSheetText key={text} tone={tone}>{text}</HrSheetText>)}
        {state !== 'OTHER_LOGIN' && (isOwn || isPayHidden) ? <HrLocked>{isOwn ? OWN_LOGIN : HIDDEN_LOGIN}</HrLocked> : null}
        <HrButtons>
          {may.invite && inviteLabel ? <Button label={inviteLabel} size="sm" fullWidth={false} loading={getting === 'INVITE'} disabled={may.isInviteBlocked || sender.busy} onPress={() => void invite()} /> : null}
          {may.code ? <Button label="Show a one-time code" variant="secondary" size="sm" fullWidth={false} loading={getting === 'CODE'} disabled={sender.busy} onPress={() => void getCode()} /> : null}
          {may.cancel ? ask('cancel') : null}
          {may.block ? ask('block') : null}
          {may.unblock ? ask('unblock', 'primary') : null}
          {may.reset ? ask('reset') : null}
        </HrButtons>
      </HrSection>
      {hasPhones(state) ? <HrStaffPhones employeeId={id} name={name} ownerApproves={isOwn || isPayHidden} /> : null}

      {asking && question ? (
        <HrActionSheet
          title={question.title.join(name)}
          about={phone ? `For the number ${phone}` : name}
          follows={[question.text]}
          label={question.confirm}
          danger={question.danger}
          done={question.done}
          busy={sender.busy}
          save={async () => ((await sender.send([id], { path: loginPath(id, asking) })) ? { problem: null } : null)}
          onClose={() => setAsking(null)}
        />
      ) : null}
      {code ? <HrOneTimeCodeSheet shown={code} name={name} onClose={() => setCode(null)} /> : null}
      {refusal && !asking && !code ? <HrRefusalSheet refusal={refusal} onClose={next} /> : null}
    </>
  );
}
