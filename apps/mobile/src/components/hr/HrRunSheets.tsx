import { useState } from 'react';
import { DetailField } from '@/components/DetailField';
import { HrReasonField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrNotPaidTicks } from '@/components/hr/HrPaymentParts';
import { HrTick } from '@/components/hr/HrRunParts';
import { HrFacts, HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { StaleNotice } from '@/components/StaleNotice';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useReadSinceOpen } from '@/hooks/use-hr-pay-dues';
import { usePayRun, useRunPayments } from '@/hooks/use-hr-pay-runs';
import { useHrWindow } from '@/hooks/use-hr-window';
import { describeError } from '@/lib/errors';
import { NOT_IN_NUMBERS } from '@/lib/hr/check-text';
import { openHrAddress } from '@/lib/hr/open-page';
import { filesOf, isSaid, SAY_FIRST } from '@/lib/hr/payment-text';
import { runInWords, runPath, rupees, titleOfRun } from '@/lib/hr/payroll-format';
import {
  approvalProblem, approveRequest, APPROVING, asksWhetherKnown, laterRunIn, laterRunLabel, movesOn, notCalculatedIn, outOfDateAnswer, reasonProblem, returnRequest, reviewOldRequest, SENDING, stepProblem, type LaterRun,
} from '@/lib/hr/run-requests';
import { deleteRunRequest, DELETING } from '@/lib/hr/run-start';
import { isFullRun, type NotCalculated, type PayrollRun } from '@/lib/hr/run-types';
import { reasonText } from '@/lib/hr/run-view';
import { STILL_SENDING } from '@/lib/hr/save-problem';

/** The windows of the steps of a run. A refusal that is about the run goes to the page (`onNotice`), because the run is read again and the window goes. */
type Props = { run: PayrollRun; sender: HrSender; onNotice: (text: string) => void; onClose: () => void };

/**
 * The yes to a run in review. It names the total and the review that were on the page when the window opened, whatever is read behind it meanwhile.
 * Only whether something changed since the review is asked anew, and the server asks once more when it knows of a change that came after that.
 */
export function HrApproveRunSheet({ sender, onNotice, onClose, ...opened }: Props & { reviewedAt: string | null | undefined; knowsBooks?: boolean }) {
  const [{ run: shown, reviewedAt, knowsBooks = false }] = useState(opened);
  const { problem, sending, submit } = useHrWindow();
  const query = usePayRun(shown.id, true);
  const { isFresh, retry } = useReadSinceOpen(query);
  const now = query.data ?? shown;
  const [isRefused, setRefused] = useState(false);
  const isOutOfDate = now.outOfDate === true || isRefused;
  const [knowsIt, setKnowsIt] = useState(false);
  const isFull = isFullRun(shown);
  const netTotal = String(shown.netTotal);

  const approve = () =>
    submit({}, async () => {
      try {
        const sent = await sender.send<unknown>([shown.id], approveRequest({ runId: shown.id, netTotal, reviewedAt, knowsBooks, knowsOutOfDate: isOutOfDate && outOfDateAnswer(now, { knowsIt, isRefused }) }));
        if (!sent) return STILL_SENDING;
        showToast('Run approved');
      } catch (error) {
        if (asksWhetherKnown(error)) {
          setRefused(true);
          setKnowsIt(false);
          return APPROVING.not;
        }
        onNotice(approvalProblem(error, { netTotal }));
      }
      onClose();
    });

  return (
    <HrSheet
      title={`Approve the ${runInWords(shown)}?`}
      busy={sending}
      endIsNew={problem.window || isOutOfDate}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label="Approve" size="sm" loading={sending} disabled={!isFresh || (isOutOfDate && !knowsIt)} onPress={() => void approve()} />
        </>
      }
    >
      <DetailField label={isFull ? 'People' : 'Staff'} value={shown.employeeCount ?? shown.payslips?.length ?? 0} />
      <DetailField label="Gross" value={rupees(shown.grossTotal)} />
      <DetailField label="Deductions" value={rupees(shown.deductionsTotal)} />
      <DetailField label={isFull ? 'Net pay' : 'Net to pay'} value={rupees(shown.netTotal)} />
      <HrSheetText tone="info">{`No money moves now. ${isFull ? 'The payslips stay as they are. Afterwards only the Owner can send the run back to draft, with a reason, until somebody is paid.' : 'Paying the run is a separate step. Until then it can be sent back to draft with a reason.'}`}</HrSheetText>
      {isOutOfDate ? (
        <>
          <HrSheetText tone="warning">{`${NOT_IN_NUMBERS} To take it in, send the run back to draft first.`}</HrSheetText>
          <HrTick label="I know that" isOn={knowsIt} disabled={sending} onChange={setKnowsIt} />
        </>
      ) : null}
      {retry ? <StaleNotice message="Could not look whether something changed since the review." onRetry={retry} /> : null}
      {problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}

/** Whom the window names, and whether the server had others by then. */
export type LeftWithout = { people: readonly NotCalculated[]; changed: boolean };

/** Sends a run of the payroll of before for review. Whoever gets no payslip is named first, and only these are confirmed. */
export function HrReviewOldRunSheet({ run, asked: { people, changed }, onAsked, sender, onNotice, onClose }: Props & { asked: LeftWithout; onAsked: (next: LeftWithout) => void }) {
  const { problem, sending, submit } = useHrWindow();

  const send = () =>
    submit({}, async () => {
      try {
        const sent = await sender.send<unknown>([run.id], reviewOldRequest(run.id, people));
        if (!sent) return STILL_SENDING;
        showToast('Sent for review');
      } catch (error) {
        // Somebody was left out after this window opened: their names come before the next yes.
        const others = notCalculatedIn(error);
        if (others) {
          onAsked({ people: others, changed: true });
          return;
        }
        onNotice(describeError(error).code === 'STAFF_NOT_CALCULATED' ? 'Some people are not calculated. Check the list below, then send the run for review again.' : stepProblem(error, SENDING));
      }
      onClose();
    });

  return (
    <HrSheet
      title={`Send the ${runInWords(run)} for review?`}
      busy={sending}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label={people.length ? 'Send without them' : 'Send for review'} size="sm" loading={sending} disabled={sender.busy} onPress={() => void send()} />
        </>
      }
    >
      {changed ? <HrSheetText tone="problem">The list changed while this window was open. Check it again.</HrSheetText> : null}
      {people.length > 0 ? (
        <>
          <HrSheetText>{`${people.length === 1 ? 'This person gets' : `These ${people.length} people get`} no payslip in this run:`}</HrSheetText>
          <HrFacts lines={people.map((person) => `${person.name} (${person.employeeCode}): ${reasonText(person)}`)} />
        </>
      ) : null}
      <HrSheetText>The numbers cannot be changed while the run is in review.</HrSheetText>
      {problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}

/**
 * Sends a run in review or an approved one back to draft, with the reason for whoever corrects it. People of an approved run can stand in a
 * bank file, which can still be uploaded afterwards: for each of them somebody has to say first that it pays nobody.
 */
export function HrReturnRunSheet({ run, isFresh, sender, onNotice, onClose }: Props & { /** The run is as the server has it. */ isFresh: boolean }) {
  // As it was when the window opened: the run is read again behind it.
  const [{ id, status }] = useState(run);
  const full = isFullRun(run) ? run : null;
  const hasPayments = full !== null && status === 'APPROVED';
  const payments = useRunPayments(id, hasPayments);
  const files = payments.data ? filesOf(payments.data.payments) : [];
  const form = useHrForm<{ reason: string; said: string[] }>({ start: { reason: '', said: [] }, isTakenOnce: true, fields: ['reason'] });
  const { reason, said } = form.values;
  const [laterRun, setLaterRun] = useState<LaterRun | null>(null);
  const hasSaid = isSaid(files, said);
  const isReady = !hasPayments || (payments.isFresh && hasSaid);

  const send = () =>
    form.submit(reasonProblem(reason), async () => {
      setLaterRun(null);
      try {
        const sent = await sender.send<unknown>([id], returnRequest(id, { reason: reason.trim(), status: full ? status : null, notPaidBy: hasPayments ? files.map((file) => file.id) : null }));
        if (!sent) return STILL_SENDING;
        showToast('Run sent back to draft');
      } catch (error) {
        if (!movesOn(error)) {
          setLaterRun(laterRunIn(error, full?.ownerOnly === true));
          throw error;
        }
        onNotice(describeError(error, 'Could not send the run back').message);
      }
      onClose();
    });
  function openLater(later: LaterRun) {
    onClose();
    openHrAddress(runPath(later));
  }

  return (
    <HrFormSheet
      title={`Send the ${runInWords(run)} back to draft`}
      subtitle="It can be changed again, and needs a new review and approval."
      form={form}
      label="Send back to draft"
      disabled={!isReady || !isFresh || sender.busy}
      onSave={() => void send()}
      onClose={onClose}
    >
      {full?.warning ? <HrSheetText tone="warning">{full.warning}</HrSheetText> : null}
      <HrReasonField hint="It is shown on the run." {...form.field('reason')} />
      {hasPayments && !payments.data && !payments.isError ? <HrSheetText>Loading the list of payments.</HrSheetText> : null}
      {hasPayments && payments.isError ? <StaleNotice message="Could not load the list of payments." onRetry={() => void payments.refetch()} /> : null}
      <HrNotPaidTicks leaving={files} files={payments.data?.files ?? []} said={said} onSay={(next) => form.set({ said: next })} />
      {hasSaid ? null : <HrSheetText>{SAY_FIRST}</HrSheetText>}
      {full?.books?.state === 'BOOKED' ? <HrSheetText>Its entry in the books is turned round on the same day.</HrSheetText> : null}
      {laterRun ? <Button label={laterRunLabel(laterRun)} variant="secondary" size="sm" fullWidth={false} onPress={() => openLater(laterRun)} /> : null}
    </HrFormSheet>
  );
}

/** Deletes the draft of a leaver or an extra run, after asking once. A refusal stays in the window. */
export function HrDeleteRunSheet({ run, isFresh, sender, onDeleted, onClose }: Omit<Props, 'onNotice'> & { isFresh: boolean; onDeleted: () => void }) {
  const { problem, sending, submit } = useHrWindow();
  async function remove() {
    const isDeleted = await submit({}, async () => {
      try {
        const sent = await sender.send<unknown>([run.id], deleteRunRequest(run.id));
        if (!sent) return STILL_SENDING;
      } catch (error) {
        return stepProblem(error, DELETING);
      }
    });
    if (!isDeleted) return;
    showToast('Draft deleted');
    onDeleted();
  }
  return (
    <HrSheet
      title="Delete this draft?"
      subtitle={titleOfRun(run)}
      busy={sending}
      endIsNew={problem.window}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label="Delete" variant="danger" size="sm" loading={sending} disabled={!isFresh || sender.busy} onPress={() => void remove()} />
        </>
      }
    >
      <HrSheetText>What was typed for this run goes with it. What is typed for a month stays. Nobody is paid by it.</HrSheetText>
      {problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}
