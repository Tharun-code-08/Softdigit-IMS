import { useState } from 'react';
import { HrEmailPayslipSheet } from '@/components/hr/HrEmailPayslipSheet';
import { HrButtons, HrSection, HrText } from '@/components/hr/HrParts';
import { HrStepNotice } from '@/components/hr/HrRunParts';
import { HrFacts, HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { useHrSender, type HrSender } from '@/hooks/use-hr-answers';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { usePayslipFiles } from '@/hooks/use-hr-payslips';
import { useHrWindow } from '@/hooks/use-hr-window';
import { PAYROLL_CHANGES } from '@/lib/hr/hr-keys';
import { namesApart } from '@/lib/hr/payment-text';
import { releaseText } from '@/lib/hr/payslip-text';
import { RELEASING, releaseRequest, stepProblem } from '@/lib/hr/run-requests';
import type { FullPayslip, FullRun } from '@/lib/hr/run-types';
import { may } from '@/lib/hr/run-view';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { BEFORE_RELEASE, isOut, isReady, peopleOf, releasedText, releaseOf, releaseView, releaseWords } from '@/lib/hr/slip-release';

/** Giving out the payslips of an approved run, and their PDFs. The website's features/hr/payslips/ReleasePayslips. */

type Props = {
  run: FullRun;
  /** People who are ticked, by their id. Nobody: everybody who has none yet. */
  ticked: ReadonlySet<string>;
  /** The run is not the newest one, or something about it is on its way. */
  isBlocked: boolean;
  /** The new payroll is switched off at the moment, and the server gives out no payslip and no file. */
  isOff: boolean;
  onRelease: (slips: readonly FullPayslip[]) => void;
};
/** How many people have theirs, above the payslips, with what can be done for many at once. */
export function HrReleaseCard({ run, ticked, isBlocked, isOff, onRelease }: Props) {
  const { changes, takesFiles } = usePayRights();
  const { busy, shareAll } = usePayslipFiles();
  const { title, isAllOut, toRelease, label, zip } = releaseView(run, ticked);
  const mayRelease = may(run, 'release', changes) && !isAllOut;
  return (
    <HrSection title={title}>
      <HrText tone="muted">{BEFORE_RELEASE}</HrText>
      <HrButtons>
        {mayRelease ? <Button label={label} size="sm" fullWidth={false} disabled={isBlocked} onPress={() => onRelease(toRelease)} /> : null}
        {/* The PDF has the whole PF and ESI number. */}
        {takesFiles && !isOff && zip ? <Button label={zip.label} icon="share-outline" variant="secondary" size="sm" fullWidth={false} loading={busy} disabled={!zip.isReady} onPress={() => void shareAll({ runId: run.id, month: run.month })} /> : null}
      </HrButtons>
      {takesFiles && !isOff && zip?.isWaiting ? <HrText tone="muted">Some PDFs are still being made.</HrText> : null}
    </HrSection>
  );
}

const MOST_NAMES = 10;
/** Asked once more before people see their pay. `slips`: as they were when the window opened. */
export function HrReleaseSheet({ run, slips, sender, onNotice, onDone, onClose }: { run: FullRun; slips: readonly FullPayslip[]; sender: HrSender; onNotice: (text: string) => void; onDone: () => void; onClose: () => void }) {
  const { sending, problem, submit } = useHrWindow();
  const { title, text } = releaseWords(slips, run.month);
  const ids = peopleOf(slips);
  const everybody = ids.flatMap((id) => slips.find(({ employeeId }) => employeeId === id)?.employee ?? []);
  const names = namesApart(everybody, run.payslips.map(({ employee }) => employee));
  const more = names.length - MOST_NAMES;

  const release = () =>
    submit({}, async () => {
      try {
        const sent = await sender.send<{ released?: number } | null>([run.id], releaseRequest(run.id, ids));
        if (!sent) return STILL_SENDING;
        showToast(releasedText(sent.data?.released ?? slips.length));
        onDone();
      } catch (error) {
        onNotice(stepProblem(error, RELEASING));
      }
      onClose();
    });

  return (
    <HrSheet
      title={title}
      busy={sending}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label="Release" size="sm" loading={sending} disabled={sender.busy} onPress={() => void release()} />
        </>
      }
    >
      <HrSheetText>{text}</HrSheetText>
      <HrFacts lines={[...names.slice(0, MOST_NAMES), ...(more > 0 ? [`and ${more} more`] : [])]} />
      {problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}

/** On the page of one payslip: whether the person has it, and its PDF to open, to share, to sign and to send. */
export function HrSlipFile({ run, slip, isFresh, isOff }: { run: FullRun; slip: FullPayslip; isFresh: boolean; isOff: boolean }) {
  const { changes, takesFiles } = usePayRights();
  const sender = useHrSender(PAYROLL_CHANGES);
  const files = usePayslipFiles();
  const [asking, setAsking] = useState<'release' | 'email' | null>(null);
  const [notice, setNotice] = useState('');
  const { state, more } = releaseText(releaseOf(slip));
  const mayRelease = may(run, 'release', changes) && !isOut(slip);
  const hasFile = isReady(slip) && takesFiles && !isOff;
  // A window whose step is over is closed for good.
  if ((asking === 'release' && !mayRelease) || (asking === 'email' && !hasFile)) setAsking(null);

  const month = slip.month ?? run.month;
  const asked = { payslipId: slip.id, month, employeeCode: slip.employee.employeeCode };
  const close = () => setAsking(null);
  function ask(next: typeof asking) {
    setNotice('');
    setAsking(next);
  }
  return (
    <HrSection title={state}>
      <HrStepNotice text={notice} onClose={() => setNotice('')} />
      {more ? <HrText tone="muted">{more}</HrText> : null}
      {mayRelease ? <HrText tone="muted">{BEFORE_RELEASE}</HrText> : null}
      <HrButtons>
        {mayRelease ? <Button label="Release" size="sm" fullWidth={false} disabled={!isFresh || sender.busy} onPress={() => ask('release')} /> : null}
        {hasFile ? (
          <>
            <Button label="Open the PDF" icon="document-text-outline" variant="secondary" size="sm" fullWidth={false} disabled={files.busy} onPress={() => void files.openPayslip(asked)} />
            <Button label="Share the PDF" icon="share-outline" variant="secondary" size="sm" fullWidth={false} disabled={files.busy} onPress={() => void files.sharePayslip(asked)} />
            <Button label="Share with lines to sign" icon="create-outline" variant="secondary" size="sm" fullWidth={false} disabled={files.busy} onPress={() => void files.sharePayslip(asked, true)} />
            {changes ? <Button label="Send by email" icon="mail-outline" variant="secondary" size="sm" fullWidth={false} disabled={!isFresh} onPress={() => ask('email')} /> : null}
          </>
        ) : null}
      </HrButtons>
      {asking === 'release' ? <HrReleaseSheet run={run} slips={run.payslips.filter((one) => one.employeeId === slip.employeeId && !isOut(one))} sender={sender} onNotice={setNotice} onDone={() => undefined} onClose={close} /> : null}
      {asking === 'email' ? <HrEmailPayslipSheet payslipId={slip.id} month={month} employee={slip.employee} onClose={close} /> : null}
    </HrSection>
  );
}
