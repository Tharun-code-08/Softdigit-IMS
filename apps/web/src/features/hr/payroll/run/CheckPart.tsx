import { useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { usePayrollRuns, useReloadRun, useReviewPayrollRun, useRunCheck, type Finding, type FullRun, type RunCheck } from '@/hooks/use-payroll';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { formatRegionalDate } from '@/lib/format-money';
import { hasPermission } from '@/lib/permissions';
import { activeSupportSessionId } from '@/lib/support-session';
import { useAuthStore } from '@/store/authStore';
import { addMonths, formatMonth } from '../../data/dates';
import { useHrCan, useOwnRecord } from '../../door/use-hr-can';
import { salaryTabPath } from '../../employees/form-link';
import { Banner, Button, Card, CardTitle, DetailList, DetailRow, LoadProblem, Note, TextLink } from '../../ui/basics';
import { Checkbox } from '../../ui/fields';
import { Loaded } from '../../ui/page';
import { isUnanswered } from '../month/unanswered';
import { monthOf, noTotalText, people as peopleText, rupees } from '../payroll-format';
import { inGroups, NOT_TOLD, whyNotSend } from './check-text';

/** The points that were looked at, by their hash. `known`: what the list held when the server refused it; every other point is new. */
export type Ticks = { ticked: ReadonlySet<string>; known: ReadonlySet<string> | null };
export const NO_TICKS: Ticks = { ticked: new Set(), known: null };

type CheckProps = {
  run: FullRun;
  /** Kept by the page, so that they are still there after a look at another part of the run. */
  ticks: Ticks;
  onTicks: Dispatch<SetStateAction<Ticks>>;
  onApprove: () => void;
  onReturn: () => void;
};

/** What has to be put right and looked at before a run goes on. Which points there are, and who is told which, is up to the server. */
export function CheckPart(props: CheckProps) {
  const { run } = props;
  const check = useRunCheck(run.id);
  const reloadRun = useReloadRun(run.id);
  // The check is newer than the run: only the run says that it has to be calculated again.
  const isBehind = !!check.data && !check.data.upToDate && !run.outOfDate && run.payslips.length > 0;
  useEffect(() => { if (isBehind) reloadRun(); }, [isBehind, check.dataUpdatedAt, reloadRun]);
  return (
    <>
      {check.isRefetchError && <LoadProblem what="newest version of this check" error={check.error} onRetry={() => void check.refetch()} />}
      <Loaded query={check}>{(data) => (run.status === 'DRAFT' ? <DraftCheck {...props} check={data} /> : <ReviewCheck {...props} check={data} />)}</Loaded>
    </>
  );
}

function DraftCheck({ run, check, ticks: { ticked, known }, onTicks }: CheckProps & { check: RunCheck }) {
  const review = useReviewPayrollRun();
  const [problem, setProblem] = useState<{ title: string; message?: string } | null>(null);
  const canManage = useAuthStore((s) => hasPermission(s.user, 'payroll:manage')) && !activeSupportSessionId();
  const seesNumbers = useAuthStore((s) => hasPermission(s.user, 'employee:private'));
  const { mustFix, lookAt } = check;
  const hasPayslips = run.payslips.length > 0;
  const upToDate = check.upToDate && !run.outOfDate;
  const why = whyNotSend({ hasPayslips, upToDate, toFix: mustFix.length, open: lookAt.filter(({ hash }) => !ticked.has(hash)).length });
  // The server offers the review only for a draft that is up to date. Until then this person is told what comes first.
  const maySend = run.actions?.includes('review') || (canManage && seesNumbers && (!hasPayslips || !upToDate));

  function tick(hash: string, on: boolean) {
    onTicks((now) => {
      const next = new Set(now.ticked);
      if (on) next.add(hash); else next.delete(hash);
      return { ...now, ticked: next };
    });
  }
  async function send() {
    setProblem(null);
    try {
      await review.mutateAsync({ runId: run.id, confirmed: lookAt.map(({ code, employeeId, hash }) => ({ code, employeeId, hash })) });
      showActionSuccess({ message: 'Sent for review' });
      onTicks(NO_TICKS);
    } catch (error: unknown) {
      if (getApiErrorCode(error) === 'FINDINGS_CHANGED') {
        onTicks((now) => ({ ...now, known: new Set(lookAt.map(({ hash }) => hash)) }));
        setProblem({ title: 'The run was not sent, because the list has changed.', message: 'What is new has a mark. Look at it, then send the run again.' });
      } else if (isUnanswered(error)) setProblem({ title: 'No answer came. Look above whether the run is in review now.' });
      else setProblem({ title: 'The run was not sent for review.', message: getApiErrorMessage(error, 'Try again.') });
    }
  }
  return (
    <>
      <Limits run={run} check={check} />
      <MustFix points={mustFix} />
      <LookAt check={check} known={known} tickOf={maySend ? ({ hash }) => <Checkbox showLabel label="Looked at" checked={ticked.has(hash)} onChange={(on) => tick(hash, on)} /> : undefined} />
      <NotTold />
      {problem && <Banner tone="danger" {...problem} />}
      {maySend && (
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={why !== ''} busy={review.isPending && 'Sending'} onClick={() => void send()}>Send for review</Button>
          <p className="hr-sub text-hr-muted">{why || 'The numbers cannot be changed while the run is in review.'}</p>
        </div>
      )}
      {canManage && !seesNumbers && <Note icon="lock">Only somebody who sees bank and ID numbers can send this run for review.</Note>}
    </>
  );
}

/** For whoever may approve: everything to read before the yes. Everybody else has the same lists without the steps. */
function ReviewCheck({ run, check, onApprove, onReturn }: CheckProps & { check: RunCheck }) {
  const mayApprove = run.actions?.includes('approve');
  const { since, salaryChanged, mustFix } = check;
  const hasTotal = run.netTotal !== null && run.netTotal !== undefined;
  return (
    <>
      {mayApprove && <h2 className="hr-headline">Before you say yes</h2>}
      <Limits run={run} check={check} />
      {mustFix.length > 0 && <MustFix points={mustFix} />}
      <LookAt check={check} known={null} />
      <NotTold />
      {since && salaryChanged.length > 0 && (
        <Card aria-label="Pay changed" className="p-5">
          <p className="hr-body break-words">
            Pay changed since {formatRegionalDate(since)}: {salaryChanged.map(({ id, name }, at) => <span key={id}>{at > 0 && ', '}<TextLink to={salaryTabPath(id)}>{name}</TextLink></span>)}
          </p>
        </Card>
      )}
      <DetailList className="bg-hr-surface">
        <DetailRow label="People">{run.employeeCount ?? run.payslips.length}</DetailRow>
        <DetailRow label="Net pay">{rupees(run.netTotal)}</DetailRow>
        <DetailRow label="Paid by the company on top">{rupees(run.employer?.total)}</DetailRow>
      </DetailList>
      {mayApprove && (
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={!hasTotal} onClick={onApprove}>Approve</Button>
          {run.actions?.includes('return') && <Button look="secondary" onClick={onReturn}>Send back to draft</Button>}
          {!hasTotal && <p className="hr-sub text-hr-muted">{noTotalText(run.ownerOnlyCount)}</p>}
        </div>
      )}
    </>
  );
}

/** What nobody could compare. */
function Limits({ run, check: { comparedWith, unread } }: { run: FullRun; check: RunCheck }) {
  const runs = usePayrollRuns().data;
  const before = addMonths(monthOf(run), -1);
  return (
    <>
      {unread > 0 && <Banner tone="warning" title={`The bank or ID numbers of ${peopleText(unread)} could not be read, so nobody can say whether two people share one.`} />}
      {comparedWith === null && runs && (
        <Banner
          tone="info"
          title={runs.some((one) => monthOf(one) === before) ? `The payroll of ${formatMonth(before)} is not finished, so nothing is compared with it.` : `There is no payroll of ${formatMonth(before)} to compare with.`}
        />
      )}
    </>
  );
}

const counted = (title: string, { length }: Finding[]) => (length > 0 ? `${title} (${length})` : title);

function MustFix({ points }: { points: Finding[] }) {
  const isOwn = useOwnRecord();
  const title = counted('Must be put right', points);
  return (
    <Card aria-label={title}>
      <CardTitle>{title}</CardTitle>
      {points.length === 0 ? <p className="hr-sub px-4 pb-4">Nothing has to be put right.</p> : (
        <ul>
          {points.map((point) => {
            const isMine = isOwn({ id: point.employeeId ?? undefined });
            return <Point key={point.hash} point={point} isLinked={!isMine}>{isMine && <p className="hr-foot mt-1 text-hr-muted">Only the Owner can put this right.</p>}</Point>;
          })}
        </ul>
      )}
    </Card>
  );
}

function LookAt({ check: { lookAt, comparedWith }, known, tickOf }: { check: RunCheck; known: Ticks['known']; tickOf?: (point: Finding) => ReactNode }) {
  // Nobody can say that there is nothing while nothing was compared.
  if (lookAt.length === 0 && comparedWith === null) return null;
  const title = counted('Look at', lookAt);
  return (
    <Card aria-label={title}>
      <CardTitle>{title}</CardTitle>
      {lookAt.length === 0 && <p className="hr-sub px-4 pb-4">Nothing to look at.</p>}
      {inGroups(lookAt).map((group) => (
        <section key={group.title} aria-label={group.title}>
          <h3 className="hr-sub-strong bg-hr-subtle px-4 py-2.5">{group.title}</h3>
          <ul>{group.points.map((point) => <Point key={point.hash} point={point} isLinked isNew={known !== null && !known.has(point.hash)} action={tickOf?.(point)} />)}</ul>
        </section>
      ))}
    </Card>
  );
}

type PointProps = { point: Finding; isLinked: boolean; isNew?: boolean; action?: ReactNode; children?: ReactNode };

function Point({ point: { name, text, link }, isLinked, isNew, action, children }: PointProps) {
  return (
    <li className="border-t border-hr-pressed px-4 py-3 first:border-t-0">
      {/* Names the check box, which says the same for every point. */}
      <div role="group" aria-label={`${name}: ${text}`} className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 basis-[280px]">
          <p className="break-words">
            {isLinked ? <TextLink to={link}>{name}</TextLink> : <span className="hr-sub-strong">{name}</span>}
            {isNew && <span className="hr-caption ml-2 rounded-full bg-hr-subtle px-2 py-0.5 text-hr-muted">New</span>}
          </p>
          <p className="hr-sub mt-1 break-words">{text}</p>
          {children}
        </div>
        {action}
      </div>
    </li>
  );
}

/** For whoever the server leaves some points out for. It is said to them always, so it tells nothing about whether there are any. */
function NotTold() {
  const { changePeople } = useHrCan();
  const seesNumbers = useAuthStore((s) => hasPermission(s.user, 'employee:private'));
  return changePeople && seesNumbers ? null : <Note icon="lock">{NOT_TOLD}</Note>;
}
