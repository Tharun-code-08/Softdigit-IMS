import { HrFold } from '@/components/hr/HrFold';
import { HrNameRow, HrNames, HrRow, HrRows } from '@/components/hr/HrLinks';
import { HrItem, HrSection, HrText } from '@/components/hr/HrParts';
import { useHrPayChanges } from '@/hooks/use-hr-home';
import type { HrApprovalCounts } from '@/lib/hr/approval-counts';
import { stampText } from '@/lib/hr/clock';
import { formatMonth } from '@/lib/hr/dates';
import { endedText, historyPath, lateRows, lookCount, needsYou, RUN_STATUS, SUMMARY } from '@/lib/hr/home-rows';
import { hrChangedText, runText, sinceText } from '@/lib/hr/home-text';
import type { OwnerHome } from '@/lib/hr/home-types';
import { employeePath } from '@/lib/hr/hr-links';
import { runPath } from '@/lib/hr/payroll-format';

/** What waits for the Owner. `approvals`: undefined until it is known. `isInFront`: nothing is asked behind another page. */
export function HrNeedsYou({ owner, approvals, isInFront }: { owner: OwnerHome; approvals: Pick<HrApprovalCounts, 'total' | 'forOwner'> | undefined; isInFront: boolean }) {
  const { data: payChanges } = useHrPayChanges(isInFront);
  const { rows, isNothing } = needsYou(owner, approvals, payChanges);
  return (
    <HrSection title="Needs you">
      {isNothing ? <HrText tone="muted">Nothing waits for you.</HrText> : null}
      <HrRows rows={rows} />
    </HrSection>
  );
}

/** What else only the Owner sees, folded. */
export function HrOwnerFolds({ owner }: { owner: OwnerHome }) {
  const { run, late, look, hrChanged, since } = owner;
  const more = hrChanged.count - hrChanged.lines.length;
  return (
    <>
      <HrFold title="This payroll" summary={SUMMARY.run(run)}>
        {run ? <HrRow title={formatMonth(run.month)} text={runText(run)} status={RUN_STATUS[run.status]} to={runPath(run)} /> : <HrText tone="muted">No payroll run has been started yet.</HrText>}
        <HrRow title="All runs" to="/hr/payroll" />
      </HrFold>
      {late.length > 0 ? <HrFold title="Late" summary={SUMMARY.late(late.length)}><HrRows rows={lateRows(owner)} /></HrFold> : null}
      <HrFold title="Look before you say yes" summary={SUMMARY.look(lookCount(look))}>
        <HrText tone="muted">{sinceText(since)}</HrText>
        <Look owner={owner} />
      </HrFold>
      <HrFold title="What HR changed" summary={SUMMARY.hrChanged(hrChanged.count)}>
        <HrText tone="muted">{sinceText(since)}</HrText>
        {hrChanged.count === 0 ? <HrText>Nobody but an Owner changed settings, check-in rules, shifts or holidays.</HrText> : null}
        {hrChanged.lines.map((line) => (
          <HrItem key={line.id} first={false}>
            <HrText tone="strong">{hrChangedText(line)}</HrText>
            <HrText tone="muted">{`${line.by}, ${stampText(line.at)}`}</HrText>
          </HrItem>
        ))}
        {more > 0 ? <HrText tone="muted">{`and ${more} more`}</HrText> : null}
        <HrRow title="Change history" to={historyPath(since, 'setup')} />
      </HrFold>
    </>
  );
}

/** What is new since the last approval. */
function Look({ owner: { look, since } }: { owner: OwnerHome }) {
  const { added, left, bank, pay, endedParts, sameNumber } = look;
  const moreNumbers = sameNumber.count - sameNumber.numbers.length;
  const history = (kind?: 'employee') => ({ label: 'Change history', to: historyPath(since, kind) });
  return (
    <>
      {lookCount(look) === 0 ? <HrText>Nobody is new or has left, and no bank account and no salary was changed.</HrText> : null}
      <HrNameRow title="New people" list={added} to={(id) => employeePath(id)} all={history('employee')} />
      <HrNameRow title="Have left" list={left} to={(id) => employeePath(id)} all={history('employee')} />
      <HrNameRow title="Bank account changed" list={bank} to={(id) => employeePath(id, 'bank')} all={history('employee')} />
      <HrNameRow title="Salary changed" list={pay} to={(id) => employeePath(id, 'history')} all={history()} />
      {endedParts.count > 0 ? <HrRow title={`Ended for everybody: ${endedParts.count}`} text={endedText(endedParts)} to="/hr/payroll/components" /> : null}
      {sameNumber.count > 0 ? (
        <HrItem first={false}>
          <HrText tone="strong">{`One mobile number for more than one person: ${sameNumber.count}`}</HrText>
          {sameNumber.numbers.map((same) => <HrNames key={same.people[0]?.id} list={same} to={(id) => employeePath(id)} />)}
          {moreNumbers > 0 ? <HrText tone="muted">{`and ${moreNumbers} more`}</HrText> : null}
        </HrItem>
      ) : null}
    </>
  );
}
