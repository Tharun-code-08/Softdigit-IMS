import type { OwnerHome, RunSince } from '@/hooks/use-hr-home';
import { usePayChanges } from '@/hooks/use-pay-changes';
import { stampText } from '../attendance/clock';
import { formatDate, formatMonth } from '../data/dates';
import { periodOf, runPath } from '../payroll/payroll-format';
import { RUN_STATUS } from '../payroll/RunsPage';
import { Card, CardTitle, TextLink } from '../ui/basics';
import { hrChangedText, lateText, runText, sinceText } from './home-text';
import { Calm, employeePath, LinkRow, NameRow, Names } from './home-parts';
import { APPROVALS, FOR_OWNER } from './ToDo';

const runOf = (month: string) => runPath(periodOf(month));
/** A month can have the run of HR and the Owner's own. */
const runRow = ({ month, id, ownerOnly, type = 'MONTHLY', people = [] }: RunSince) => ({
  // Everything but the monthly run of HR opens by its id.
  to: runPath({ ...periodOf(month), id, ownerOnly: ownerOnly || type !== 'MONTHLY' }),
  title: { MONTHLY: `${ownerOnly ? 'Your own payroll' : 'Payroll'} of ${formatMonth(month)}`, LEAVER: `Leaver run of ${people.join(', ')}`, EXTRA: `Extra run of ${formatMonth(month)}` }[type],
});

/** What only the Owner sees. Each is a card in the columns of the page. */
export function OwnerBlocks({ owner, approvals }: { owner: OwnerHome; /** How many wait, and how many of them only the Owner can decide. Undefined until it is known. */ approvals?: { total: number; forOwner: number } }) {
  const { needsYou, late, leaverLogins, run } = owner;
  // Null without the new payroll, undefined until it is known.
  const { data: changes } = usePayChanges();
  const isNothing = needsYou.length === 0 && !leaverLogins && approvals?.total === 0 && changes !== undefined && !changes?.length;
  return (
    <>
      <Card aria-label="Needs you">
        <CardTitle>Needs you</CardTitle>
        {isNothing && <Calm>Nothing waits for you.</Calm>}
        <ul>
          {needsYou.map((waiting) => ({ ...runRow(waiting), since: waiting.since })).map(({ to, title, since }) => (
            <LinkRow key={to} to={to} title={title} text={since ? `Waits for your yes since ${stampText(since)}` : 'Waits for your yes'} status="run-review" />
          ))}
          {changes && changes.length > 0 && <LinkRow to="/hr/payroll/changes" title={`Changes of pay and accounts: ${changes.length}`} text="They count only once you say yes" />}
          {approvals && approvals.forOwner > 0 && <LinkRow to={FOR_OWNER} title={`Approvals for you alone: ${approvals.forOwner}`} text="About somebody who works for HR, or a login that only you can approve" />}
          {approvals && approvals.forOwner === 0 && approvals.total > 0 && <LinkRow to={APPROVALS} title={`Approvals: ${approvals.total}`} text="You can decide them, and so can whoever works for HR" />}
          {leaverLogins && <LinkRow to={leaverLogins.to} title="Logins of leavers" text={leaverLogins.text} />}
        </ul>
      </Card>
      <Card aria-label="This payroll">
        <CardTitle action={<TextLink to="/hr/payroll">All runs</TextLink>}>This payroll</CardTitle>
        {run
          ? <ul><LinkRow to={runOf(run.month)} title={formatMonth(run.month)} text={runText(run)} status={RUN_STATUS[run.status]} /></ul>
          : <Calm>No payroll run has been started yet.</Calm>}
      </Card>
      {late.length > 0 && (
        <Card aria-label="Late">
          <CardTitle>Late</CardTitle>
          <ul>
            {late.map((unpaid) => ({ ...runRow(unpaid), text: lateText(unpaid) })).map(({ to, title, text }) => (
              <LinkRow key={to} to={to} title={title} text={text} status="run-approved" />
            ))}
          </ul>
        </Card>
      )}
      <Look owner={owner} />
      <HrChanges owner={owner} />
    </>
  );
}

/** Without a kind it has every change: a salary is changed in the pay lines and in the staff record, which are two kinds. */
const historyOf = ({ day }: OwnerHome['since'], kind?: 'employee' | 'setup') => ({ to: `/hr/history?${kind ? `kind=${kind}&` : ''}from=${day}`, label: 'Change history' });

function Look({ owner: { look, since } }: { owner: OwnerHome }) {
  const { added, left, bank, pay, endedParts, sameNumber } = look;
  const isCalm = added.count + left.count + bank.count + pay.count + endedParts.count + sameNumber.count === 0;
  const moreNumbers = sameNumber.count - sameNumber.numbers.length;
  const moreParts = endedParts.count - endedParts.parts.length;
  const partTexts = endedParts.parts.map(({ part, lastDay }) => `${part}, last day ${formatDate(lastDay)}`);
  return (
    <Card aria-label="Look before you say yes">
      <CardTitle>Look before you say yes</CardTitle>
      <p className="hr-foot px-4 pb-3 text-hr-muted">{sinceText(since)}</p>
      {isCalm && <Calm>Nobody is new or has left, and no bank account and no salary was changed.</Calm>}
      <ul>
        <NameRow title="New people" list={added} to={employeePath} all={historyOf(since, 'employee')} />
        <NameRow title="Have left" list={left} to={employeePath} all={historyOf(since, 'employee')} />
        <NameRow title="Bank account changed" list={bank} to={(id) => employeePath(id, 'bank')} all={historyOf(since, 'employee')} />
        <NameRow title="Salary changed" list={pay} to={(id) => employeePath(id, 'history')} all={historyOf(since)} />
        {endedParts.count > 0 && (
          <LinkRow to="/hr/payroll/components" title={`Ended for everybody: ${endedParts.count}`} text={[...partTexts, ...(moreParts > 0 ? [`And ${moreParts} more`] : [])].join('. ')} />
        )}
        {sameNumber.count > 0 && (
          <li className="flex flex-col gap-1 border-t border-hr-line px-4 py-3">
            <p className="hr-body-medium">One mobile number for more than one person: {sameNumber.count}</p>
            {sameNumber.numbers.map((same) => <Names key={same.people[0].id} list={same} to={employeePath} />)}
            {moreNumbers > 0 && <p className="hr-sub">and {moreNumbers} more</p>}
          </li>
        )}
      </ul>
    </Card>
  );
}

function HrChanges({ owner: { hrChanged: { count, lines }, since } }: { owner: OwnerHome }) {
  const history = historyOf(since, 'setup');
  return (
    <Card aria-label="What HR changed">
      <CardTitle action={<TextLink to={history.to} aria-label={`${history.label}: What HR changed`}>{history.label}</TextLink>}>What HR changed</CardTitle>
      <p className="hr-foot px-4 pb-3 text-hr-muted">{sinceText(since)}</p>
      {count === 0 && <Calm>Nobody but an Owner changed settings, check-in rules, shifts or holidays.</Calm>}
      <ul>
        {lines.map((line) => (
          <li key={line.id} className="border-t border-hr-line px-4 py-3">
            <p className="hr-body-medium wrap-anywhere">{hrChangedText(line)}</p>
            <p className="hr-foot text-hr-muted">{line.by}, {stampText(line.at)}</p>
          </li>
        ))}
      </ul>
      {count > lines.length && <Calm>and {count - lines.length} more</Calm>}
    </Card>
  );
}
