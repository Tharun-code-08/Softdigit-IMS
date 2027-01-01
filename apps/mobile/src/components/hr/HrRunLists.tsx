import { useState } from 'react';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { HrAmountLine } from '@/components/hr/HrAmounts';
import { HrFold } from '@/components/hr/HrFold';
import { HrRow } from '@/components/hr/HrLinks';
import { HrSection, HrText } from '@/components/hr/HrParts';
import { HrNamedFold, HrRunNotices } from '@/components/hr/HrRunParts';
import { HrOwnRunButton } from '@/components/hr/HrRunStart';
import { StaleNotice } from '@/components/StaleNotice';
import { Button } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHiddenPeople } from '@/hooks/use-hr-pay-runs';
import { useHrRuns, usePayRights } from '@/hooks/use-hr-payroll';
import { isMonthClose } from '@/lib/hr/check-text';
import { formatMonth } from '@/lib/hr/dates';
import { employeePath } from '@/lib/hr/hr-links';
import { coversPath } from '@/lib/hr/hr-pages';
import { companyRows } from '@/lib/hr/line-text';
import { openHrAddress } from '@/lib/hr/open-page';
import { inOwnersRunText, isOtherRun, people, rupees } from '@/lib/hr/payroll-format';
import { runOfMonth } from '@/lib/hr/run-start';
import { isFullRun, type CompanyPart, type PayrollRun } from '@/lib/hr/run-types';
import { canDecideForAll, hiddenTitle, leftOut } from '@/lib/hr/run-view';

/** Who is not in the payslips of a run and why, and what the company pays on top of them. The website's NotCalculatedList, OwnerOnlyNote and month/CompanyPart. */

/** `isOff`: the new payroll is switched off at the moment, and the pages behind the names are closed. */
export function HrRunLists({ run, isOff }: { run: PayrollRun; isOff: boolean }) {
  const { isOwnerOrHr } = usePayRights();
  const { answersApprovals } = useHrRights();
  const { notCalculated, payGaps } = leftOut(run);
  const full = isFullRun(run) ? run : null;
  const elsewhere = full?.elsewhere ?? [];
  const decidesForAll = full !== null && isOwnerOrHr && canDecideForAll(full);
  return (
    <>
      {!full || (!full.ownerOnly && !isOtherRun(full)) ? <OwnersPeople run={run} isOff={isOff} /> : null}
      {isOff ? null : (
        <HrNamedFold title={`Not calculated: ${people(notCalculated.length)}`} text="They get no payslip in this run." rows={notCalculated.map((row) => (!answersApprovals && isMonthClose(row.to) ? { ...row, to: undefined } : row))}>
          {decidesForAll ? <Button label="Decide for everybody" variant="secondary" size="sm" fullWidth={false} onPress={() => openHrAddress(coversPath({ onlyOpen: true }))} /> : null}
        </HrNamedFold>
      )}
      <HrNamedFold
        title={`In another run: ${people(elsewhere.length)}`}
        text={`${formatMonth(run.month)} of these people is in another run, so it is not in this one.`}
        rows={elsewhere.map(({ id, name, runId }) => ({ id, title: name, text: 'Opens that run', to: `/hr/payroll/runs/${runId}` }))}
      />
      {isOff ? null : <HrNamedFold title={`Days without pay: ${people(payGaps.length)}`} text="They get a payslip, but no earning is set for some of the days they were employed this month." rows={payGaps} />}
      {full?.employer ? <HrCompanyPart paid={full.employer} title="Paid by the company on top" about="None of it is taken from anybody's pay." /> : null}
    </>
  );
}

/** What the company pays on top, for a whole run or for one payslip. Nothing when it pays nothing. */
export function HrCompanyPart({ paid, title, about }: { paid: CompanyPart & { pfAdmin?: string }; title: string; about: string }) {
  const rows = companyRows(paid);
  if (rows.length === 0) return null;
  return (
    <HrFold title={title} summary={rupees(paid.total)}>
      <HrText tone="muted">{about}</HrText>
      {rows.map(({ label, amount, isTotal }) => <HrAmountLine key={label} label={label} amount={rupees(amount)} isTotal={isTotal} />)}
    </HrFold>
  );
}

/** The people of the month whose pay only the Owner sees: how many for everybody else, and who for the Owner. */
function OwnersPeople({ run, isOff }: { run: PayrollRun; isOff: boolean }) {
  const { isOwner } = usePayRights();
  const [isOpen, setOpen] = useState(false);
  const { ownerOnlyCount: count = 0, hiddenSinceCount: since = 0 } = run;
  // Somebody was hidden after the approval: their payslip is in this run, and nobody else is shown it.
  if (!isOwner && isFullRun(run) && since > 0) return <HrRunNotices notices={[{ tone: 'plain', title: `The pay of ${people(since)} of this run is with the Owner.` }]} />;
  if (count === 0) return null;
  if (!isOwner) return <HrRunNotices notices={[{ tone: 'plain', title: inOwnersRunText(count), message: 'Only the Owner sees this pay, so it is not in the payslips and totals here.' }]} />;
  const isFull = isFullRun(run);
  return (
    <HrSection title={hiddenTitle(count, isFull)}>
      <HrText tone="muted">{`Nobody else sees their names here. ${isFull ? 'They belong into your own run.' : 'No payroll run pays them: you pay them yourself, outside payroll.'}`}</HrText>
      {isOpen ? <HiddenPeople run={run} count={count} /> : <Button label="Show who they are" variant="ghost" size="sm" fullWidth={false} onPress={() => setOpen(true)} />}
      {isFull ? <OwnRun month={run.month} isOff={isOff} /> : null}
    </HrSection>
  );
}

/** The run says only how many. Asked for once somebody wants to know. */
function HiddenPeople({ run, count }: { run: PayrollRun; count: number }) {
  const everybody = useHiddenPeople();
  if (!everybody.data) return everybody.isError ? <StaleNotice message="Could not load the list of people." onRetry={() => void everybody.refetch()} /> : <DetailSkeleton />;
  // A run that was paid before somebody's pay was hidden keeps their payslip.
  const inRun = new Set((run.payslips ?? []).map(({ employeeId }) => employeeId));
  const hidden = everybody.data.filter(({ id }) => !inRun.has(id));
  return (
    <>
      {hidden.length > count ? <HrText>Everybody whose pay you hid and who has no payslip here, also people who were not employed in this month:</HrText> : null}
      {hidden.map(({ id, name, employeeCode }) => <HrRow key={id} title={name} text={employeeCode} to={employeePath(id, 'bank')} />)}
    </>
  );
}

/** The Owner's own run of the same month. While the new payroll is switched off one can be opened, and none started. */
function OwnRun({ month, isOff }: { month: string; isOff: boolean }) {
  const { changes } = usePayRights();
  const { data: all } = useHrRuns('ALL');
  return all ? <HrOwnRunButton month={month} run={runOfMonth(all, month, true)} mayStart={changes && !isOff} /> : null;
}
