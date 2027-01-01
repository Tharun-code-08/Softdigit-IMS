import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { HrHeadedList } from '@/components/hr/HrHeadedList';
import { HrButtons } from '@/components/hr/HrParts';
import { HrPayOldRunSheet } from '@/components/hr/HrPayOldRunSheet';
import { HrRunExport } from '@/components/hr/HrRunExport';
import { HrRunHead, HrRunTotals } from '@/components/hr/HrRunHead';
import { HrRunLists } from '@/components/hr/HrRunLists';
import { HrRunBar, HrStepNotice } from '@/components/hr/HrRunParts';
import { HrApproveRunSheet, HrReturnRunSheet, HrReviewOldRunSheet, type LeftWithout } from '@/components/hr/HrRunSheets';
import { HrOldSlipRow } from '@/components/hr/HrRunSlips';
import { Button } from '@/components/ui';
import { useHrSender } from '@/hooks/use-hr-answers';
import { payRunQuery } from '@/hooks/use-hr-pay-runs';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { useWholeList } from '@/hooks/use-whole-list';
import { getApiErrorMessage } from '@/lib/api-error';
import { approvalWords } from '@/lib/hr/check-text';
import { hrKeys, PAYROLL_CHANGES } from '@/lib/hr/hr-keys';
import { people, rupees } from '@/lib/hr/payroll-format';
import { stepProblem } from '@/lib/hr/run-requests';
import { builtNotice, BUILDING, calculateRequest, type Built } from '@/lib/hr/run-start';
import { isFullRun, type OldPayslip, type OldRun } from '@/lib/hr/run-types';
import { closedText, hasToCalculate, may, movedText, noPayslips, oldRunNotices } from '@/lib/hr/run-view';

type Asking = { step: 'review'; asked: LeftWithout } | { step: 'approve' } | { step: 'return' } | { step: 'pay' };
const slipId = ({ id }: OldPayslip) => id;

/** A run of the payroll of before: its payslips, who is left out, and its steps. The website's payroll/RunPage. */
export function HrOldRun({ run, isFresh }: { run: OldRun; isFresh: boolean }) {
  const { id, status, netTotal, employeeCount, payslips = [] } = run;
  const { changes } = usePayRights();
  const queryClient = useQueryClient();
  const sender = useHrSender(PAYROLL_CHANGES);
  const screenOpen = useScreenOpen();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [notice, setNotice] = useState('');
  const [checking, setChecking] = useState(false);
  /** What the last build did. It says nothing any more once the run was in review. */
  const [built, setBuilt] = useState<Built | null>(null);
  if (built && status !== 'DRAFT') setBuilt(null);
  const mayDo = { review: may(run, 'review', changes), approve: may(run, 'approve', changes), return: may(run, 'return', changes), pay: may(run, 'pay', changes) };
  // A window whose step is over is closed for good, or it would open again by itself, with old names or totals, once the run is back there.
  if (asking && !mayDo[asking.step]) {
    setAsking(null);
    setNotice(closedText(status));
  }
  const list = useWholeList({ data: run, isError: false, isRefetchError: false, error: null, refetch: () => queryClient.invalidateQueries({ queryKey: hrKeys.payRun(id) }) }, payslips, slipId);
  const isBusy = sender.isBusy(id) || checking;
  const isBlocked = isBusy || !isFresh;
  const hasTotal = netTotal !== undefined && netTotal !== null;

  function ask(next: Asking) {
    setNotice('');
    setAsking(next);
  }
  async function build() {
    setNotice('');
    setBuilt(null);
    try {
      const sent = await sender.send<Built>([id], calculateRequest(id));
      if (sent) setBuilt(sent.data);
    } catch (error) {
      setNotice(stepProblem(error, BUILDING));
    }
  }
  /** The list on the screen may be old, and nobody may be left out without being named: it is read again first. */
  async function openReview() {
    setNotice('');
    setChecking(true);
    try {
      const latest = await queryClient.fetchQuery({ ...payRunQuery(id), staleTime: 0 });
      if (!screenOpen()) return;
      if (latest.status !== 'DRAFT') setNotice(movedText(latest.status));
      else if (!isFullRun(latest) && may(latest, 'review', changes)) setAsking({ step: 'review', asked: { people: latest.notCalculated ?? [], changed: false } });
      else setNotice('Something about this run changed, so it cannot be sent for review now. Look at it again.');
    } catch (error) {
      setNotice(getApiErrorMessage(error, 'Could not check who is not calculated.'));
    } finally {
      setChecking(false);
    }
  }

  const shared = { run, sender, onNotice: setNotice, onClose: () => setAsking(null) };
  const mayBuild = may(run, 'generate', changes);
  const hasToBuild = hasToCalculate(run, changes);
  return (
    <>
      <HrStepNotice text={notice} onClose={() => setNotice('')} />
      <HrHeadedList
        list={list}
        about="the payslips"
        readAgain={hrKeys.payRun(id)}
        renderItem={(slip) => <HrOldSlipRow run={run} slip={slip} />}
        empty={{ icon: 'document-text-outline', ...noPayslips(run, changes) }}
        head={
          <>
            <HrRunHead run={run} notices={[...oldRunNotices(run), ...(built && status === 'DRAFT' ? [builtNotice(built, { isFull: false })] : [])]} />
            <HrRunTotals run={run} />
            {mayDo.return ? <HrButtons><Button label="Send back to draft" variant="secondary" size="sm" fullWidth={false} disabled={isBlocked} onPress={() => ask({ step: 'return' })} /></HrButtons> : null}
            {mayBuild && !hasToBuild ? <HrButtons><Button label="Build payslips" icon="refresh" variant="secondary" size="sm" fullWidth={false} disabled={isBlocked} onPress={() => void build()} /></HrButtons> : null}
            <HrRunExport run={run} />
            <HrRunLists run={run} isOff={false} />
          </>
        }
      />
      {hasToBuild ? (
        <HrRunBar words="">
          <Button label="Build payslips" loading={isBusy} disabled={isBlocked} onPress={() => void build()} />
        </HrRunBar>
      ) : null}
      {mayDo.review && !hasToBuild ? (
        <HrRunBar words="">
          <Button label="Send for review" loading={isBusy} disabled={isBlocked || payslips.length === 0 || run.outOfDate === true} onPress={() => void openReview()} />
        </HrRunBar>
      ) : null}
      {mayDo.approve ? (
        <HrRunBar words={approvalWords(run)}>
          <Button label="Approve" loading={isBusy} disabled={isBlocked || !hasTotal} onPress={() => ask({ step: 'approve' })} />
        </HrRunBar>
      ) : null}
      {mayDo.pay ? (
        <HrRunBar words={`${people(employeeCount ?? payslips.length)}, ${rupees(netTotal)} net`}>
          <Button label="Pay the run" loading={isBusy} disabled={isBlocked || !hasTotal} onPress={() => ask({ step: 'pay' })} />
        </HrRunBar>
      ) : null}
      {asking?.step === 'review' ? <HrReviewOldRunSheet {...shared} asked={asking.asked} onAsked={(asked) => setAsking({ step: 'review', asked })} /> : null}
      {asking?.step === 'approve' ? <HrApproveRunSheet {...shared} reviewedAt={run.reviewedAt} /> : null}
      {asking?.step === 'return' ? <HrReturnRunSheet {...shared} isFresh={isFresh} /> : null}
      {asking?.step === 'pay' ? <HrPayOldRunSheet {...shared} isFresh={isFresh} /> : null}
    </>
  );
}
