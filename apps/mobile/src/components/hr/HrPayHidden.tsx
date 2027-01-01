import { useState } from 'react';
import { HrReasonField } from '@/components/hr/HrFields';
import { HrButtons, HrSection, HrText } from '@/components/hr/HrParts';
import { HrFacts, HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { HrWhatHappens } from '@/components/hr/HrWhatHappens';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useOwnRunsFrom, usePayInBooks } from '@/hooks/use-hr-employee-facts';
import { STAFF_CHANGED } from '@/hooks/use-hr-employees';
import { useHrRuns } from '@/hooks/use-hr-payroll';
import { useHrWindow } from '@/hooks/use-hr-window';
import type { Employee } from '@/lib/hr/employee-types';
import { openHrAddress } from '@/lib/hr/open-page';
import { hiddenResult, hideEffects, showEffects, unfinishedName, unfinishedRuns, unfinishedTitle, whatToFinish, whoSeesText, type HidePayResult, type Unfinished } from '@/lib/hr/pay-hidden';
import { runPath } from '@/lib/hr/payroll-format';
import { noAnswerText, STILL_SENDING } from '@/lib/hr/save-problem';

/** For the Owner alone: who sees the pay of this person, with the way to hide it or show it again. The website's PayHiddenCard. */
export function HrPayHidden({ employee, canChange }: { employee: Employee; /** False once the plan has ended. */ canChange: boolean }) {
  const [asking, setAsking] = useState(false);
  const isHidden = employee.payHidden === true;
  const ownRuns = useOwnRunsFrom();
  return (
    <HrSection title="Who sees this pay">
      <HrText>{whoSeesText(isHidden, ownRuns)}</HrText>
      {canChange ? <HrButtons><Button label={isHidden ? 'Show it again' : 'Hide this pay'} icon={isHidden ? 'eye-outline' : 'eye-off-outline'} variant="secondary" size="sm" fullWidth={false} onPress={() => setAsking(true)} /></HrButtons> : null}
      {asking ? <HidePaySheet employee={employee} ownRuns={ownRuns} onClose={() => setAsking(false)} /> : null}
    </HrSection>
  );
}

/** One window for the question, what stands in the way, and what was taken away with it. The server asks for the code. */
function HidePaySheet({ employee: { id, name, employeeCode, payHidden }, ownRuns, onClose }: { employee: Employee; ownRuns: string | null; onClose: () => void }) {
  // As it was when the window opened: the record is read again before the window closes.
  const [hide] = useState(payHidden !== true);
  const [reason, setReason] = useState('');
  const [unfinished, setUnfinished] = useState<Unfinished[]>([]);
  const [result, setResult] = useState<HidePayResult | null>(null);
  const sender = useHrSender(STAFF_CHANGED);
  const inBooks = usePayInBooks(id, hide).data === true;
  const runs = useHrRuns('MONTHLY', unfinished.length > 0).data;
  // What is hidden stays so however often it is sent.
  const { problem, sending, submit } = useHrWindow(['reason'], { noAnswer: noAnswerText(true) });

  const save = () =>
    submit({}, async () => {
      setUnfinished([]);
      try {
        const sent = await sender.send<HidePayResult>([id], { method: 'PUT', path: `/employees/${encodeURIComponent(id)}/pay-hidden`, body: { hidden: hide, ...(reason.trim() ? { reason: reason.trim() } : {}) } });
        if (!sent) return STILL_SENDING;
        showToast(hide ? 'Pay hidden' : 'Pay shown again');
        if (sent.data.removedFromDrafts.length > 0 || sent.data.invitationCancelled) setResult(sent.data);
        else onClose();
      } catch (error) {
        const waiting = unfinishedRuns(error);
        if (!waiting) throw error;
        setUnfinished(waiting);
        return `${unfinishedTitle(name, waiting.length)}.`;
      }
    });

  function openRun(run: Unfinished) {
    onClose();
    openHrAddress(runPath(run));
  }

  if (result) {
    const { drafts, invitation } = hiddenResult(result);
    return (
      <HrSheet title={`The pay of ${name} is hidden`} subtitle={employeeCode} onClose={onClose} footer={<Button label="Done" size="sm" onPress={onClose} />}>
        {drafts.length > 0 ? <HrFacts heading lines={['Taken out of these drafts:', ...drafts]} /> : null}
        {invitation ? <HrSheetText>{invitation}</HrSheetText> : null}
      </HrSheet>
    );
  }
  return (
    <HrSheet
      title={hide ? `Hide the pay of ${name}?` : `Show the pay of ${name} again?`}
      subtitle={employeeCode}
      busy={sending}
      endIsNew={problem.window}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label={hide ? 'Hide the pay' : 'Show the pay'} size="sm" loading={sending} onPress={() => void save()} />
        </>
      }
    >
      <HrWhatHappens effects={hide ? hideEffects(name, { ownRuns, inBooks }) : showEffects(ownRuns)} />
      <HrReasonField label="Reason (you can leave it out)" hint={hide ? 'Others can read it in the history once the pay is shown again.' : 'Others can read it in the history.'} value={reason} onChange={setReason} error={problem.fields.reason} />
      {problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
      {unfinished.length > 0 ? (
        <>
          <HrSheetText>{`${whatToFinish(unfinished, runs)} Then hide the pay.`}</HrSheetText>
          <HrButtons>
            {unfinished.map((run) => <Button key={run.id ?? run.month} label={unfinishedName(run)} variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Open ${unfinishedName(run)}`} onPress={() => openRun(run)} />)}
          </HrButtons>
        </>
      ) : null}
    </HrSheet>
  );
}
