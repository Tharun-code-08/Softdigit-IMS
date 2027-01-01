import { useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { useAllPayrollRuns, usePayrollRuns, useReadAgain, useReviewPayrollRun, useRunCheck, type Finding, type FullRun, type RunCheck } from '@/hooks/use-payroll';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { activeSupportSessionId } from '@/lib/support-session';
import { useAuthStore } from '@/store/authStore';
import { addMonths, formatMonth } from '../../data/dates';
import { useHrCan, useIsOwnerOrHr, useOwnRecord } from '../../door/use-hr-can';
import { salaryTabPath } from '../../employees/form-link';
import { Banner, Button, Card, CardTitle, DetailList, DetailRow, LoadProblem, Note, TextLink } from '../../ui/basics';
import { Checkbox } from '../../ui/fields';
import { Loaded } from '../../ui/page';
import { isUnanswered } from '../month/unanswered';
import { isOtherRun, monthOf, noTotalText, people as peopleText, rupees } from '../payroll-format';
import { inGroups, longDay, NOT_TOLD, NOTHING_IN_BOOKS, whyNotSend } from './check-text';
import { NO_TICKS, type Ticks } from './use-ticks';

type CheckProps = {
  run: FullRun;
  /** Kept by the page, so that they are still there after a look at another part of the run or another page. */
  ticks: Ticks;
  onTicks: Dispatch<SetStateAction<Ticks>>;
  /** With the review that the points on the page belong to. `knowsBooks`: somebody has said that they know whose pay the books show. */
  onApprove: (reviewedAt: string, knowsBooks: boolean) => void;
  onReturn: () => void;
};

/** What has to be put right and looked at before a run goes on. Which points there are, and who is told which, is up to the server. */
export function CheckPart(props: CheckProps) {
  const { run } = props;
  const check = useRunCheck(run.id);
  const { run: readRun, both: readBoth, isReading } = useReadAgain(run.id);
  // The check is newer than the run: only the run says whether it has to be calculated again.
  const isBehind = !!check.data && check.data.upToDate === !!run.outOfDate && run.payslips.length > 0;
  useEffect(() => { if (isBehind) readRun(); }, [isBehind, check.dataUpdatedAt, readRun]);
  // Somebody approved the run meanwhile, and there is no check for it any more.
  const isOver = getApiErrorCode(check.error) === 'RUN_STATUS_CHANGED';
  useEffect(() => { if (isOver) readRun(); }, [isOver, check.errorUpdatedAt, readRun]);
  // They are about other payslips or another review, because one of them is older. '' while they fit.
  const [ofRun, ofCheck] = [stateOf(run), check.data ? stateOf(check.data) : ''];
  const difference = check.data && ofRun !== ofCheck ? `${ofRun} ${ofCheck}` : '';
  /** Each difference is read again once by itself, so that it can never go round in a circle. */
  const [seen, setSeen] = useState<readonly string[]>([]);
  const isNewDifference = difference !== '' && !isReading && !seen.includes(difference);
  useEffect(() => {
    if (!isNewDifference) return;
    setSeen((before) => [...before, difference]);
    readBoth();
  }, [isNewDifference, difference, readBoth]);
  const isReady = !!check.data && !difference && !check.isRefetchError;
  const reviewedAt = isReady ? check.data.reviewedAt : null;
  return (
    <>
      {difference && !check.isRefetchError && (isReading || isNewDifference
        ? <Banner tone="info" title="The check is read again." />
        : <Banner tone="danger" title="The run and its check do not fit together" message="Somebody may be working on the run." action={<Button look="secondary" size="small" onClick={readBoth}>Try again</Button>} />)}
      {check.isRefetchError && <LoadProblem what="newest version of this check" error={check.error} onRetry={() => void check.refetch()} />}
      <Loaded query={check}>{(data) => (run.status === 'DRAFT' ? <DraftCheck {...props} check={data} isReady={isReady} /> : <ReviewCheck run={run} check={data} />)}</Loaded>
      {/* Sending back asks for no check, so it is there without one too. */}
      {run.status === 'REVIEW' && run.actions?.includes('approve') && <ApprovalSteps {...props} reviewedAt={reviewedAt} />}
    </>
  );
}

/** Which payslips, and which review. */
const stateOf = ({ calculation, reviewedAt }: Pick<RunCheck, 'calculation' | 'reviewedAt'> | FullRun) => `${calculation ?? '-'} ${reviewedAt ?? '-'}`;

function DraftCheck({ run, check, isReady, ticks: { ticked, known }, onTicks }: CheckProps & { check: RunCheck; isReady: boolean }) {
  const review = useReviewPayrollRun();
  const [problem, setProblem] = useState<{ title: string; message?: string } | null>(null);
  const canManage = useAuthStore((s) => hasPermission(s.user, 'payroll:manage')) && !activeSupportSessionId();
  const isOwnerOrHr = useIsOwnerOrHr();
  /** The run as it was sent, until it is read again. */
  const [sent, setSent] = useState<FullRun | null>(null);
  const isSent = sent === run;
  const { mustFix, lookAt } = check;
  const hasPayslips = run.payslips.length > 0;
  const upToDate = check.upToDate && !run.outOfDate;
  const why = whyNotSend({ hasPayslips, upToDate, toFix: mustFix.length, open: lookAt.filter(({ hash }) => !ticked.has(hash)).length });
  // The server offers the review only for a draft that is up to date. Until then this person is told what comes first.
  const maySend = run.actions?.includes('review') || (canManage && isOwnerOrHr && (!hasPayslips || !upToDate));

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
      await review.mutateAsync({ runId: run.id, calculation: check.calculation, confirmed: lookAt.map(({ code, employeeId, hash }) => ({ code, employeeId, hash })) });
      showActionSuccess({ message: 'Sent for review' });
      setSent(run);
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
      <LookAt check={check} known={known} tickOf={maySend ? ({ hash }) => <Checkbox showLabel label="Looked at" checked={isSent || ticked.has(hash)} onChange={(on) => tick(hash, on)} /> : undefined} />
      <NotTold />
      {problem && <Banner tone="danger" {...problem} />}
      {maySend && run.warning && <Banner tone="warning" title={run.warning} />}
      {maySend && (
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={!isSent && (why !== '' || !isReady)} busy={(review.isPending || isSent) && 'Sending'} onClick={() => void send()}>Send for review</Button>
          <p className="hr-sub text-hr-muted">{(!isSent && why) || 'The numbers cannot be changed while the run is in review.'}</p>
        </div>
      )}
      {!isOwnerOrHr && <Note icon="lock">Only the Owner or HR can send this run for review.</Note>}
    </>
  );
}

/** For whoever may approve: everything to read before the yes. Everybody else has the same lists. */
function ReviewCheck({ run, check }: { run: FullRun; check: RunCheck }) {
  const mayApprove = run.actions?.includes('approve');
  const { since, salaryChanged, changedAfterReview = [], mustFix } = check;
  return (
    <>
      {mayApprove && <h2 className="hr-headline">Before you say yes</h2>}
      <Limits run={run} check={check} />
      {mustFix.length > 0 && <MustFix points={mustFix} />}
      <LookAt check={check} known={null} />
      <NotTold />
      {((since && salaryChanged.length > 0) || changedAfterReview.length > 0) && (
        <Card aria-label="Pay changed" className="flex flex-col gap-3 p-5">
          {since && salaryChanged.length > 0 && <p className="hr-body break-words">Pay changed since the last payroll: <Names people={salaryChanged} /></p>}
          {changedAfterReview.length > 0 && <p className="hr-body break-words">Pay changed after this review, so it is not in these numbers: <Names people={changedAfterReview} /></p>}
        </Card>
      )}
      <DetailList className="bg-hr-surface">
        <DetailRow label="People">{run.employeeCount ?? run.payslips.length}</DetailRow>
        <DetailRow label="Net pay">{rupees(run.netTotal)}</DetailRow>
        <DetailRow label="Paid by the company on top">{rupees(run.employer?.total)}</DetailRow>
      </DetailList>
    </>
  );
}

/** In one line, each with the pay of the person behind it. */
const Names = ({ people }: { people: RunCheck['salaryChanged'] }) => people.map(({ id, name }, at) => <span key={id}>{at > 0 && ', '}<TextLink to={salaryTabPath(id)}>{name}</TextLink></span>);

/** `reviewedAt`: the review that the points on the page belong to. Null: there are none for this run yet, so nobody can say yes. */
function ApprovalSteps({ run, reviewedAt, onApprove, onReturn }: CheckProps & { reviewedAt: string | null }) {
  const hasTotal = run.netTotal !== null && run.netTotal !== undefined;
  const mustKnow = run.books?.mustKnow ?? null;
  /** The sentence that was ticked. Another one has to be read first. */
  const [known, setKnown] = useState<string | null>(null);
  const knows = mustKnow !== null && known === mustKnow;
  return (
    <>
      <BooksBefore run={run} />
      {mustKnow && (
        <>
          <Banner tone="warning" title={mustKnow} />
          <Checkbox showLabel label="I know that" checked={knows} onChange={(on) => setKnown(on ? mustKnow : null)} />
    
    </>
    )}
    <div className="flex flex-wrap items-center gap-3">
      <Button disabled={!hasTotal || !reviewedAt || (mustKnow !== null && !knows)} onClick={() => reviewedAt && onApprove(reviewedAt, knows)}>Approve</Button>
      {run.actions?.includes('return') && <Button look="secondary" onClick={onReturn}>Send back to draft</Button>}
      {!hasTotal && <p className="hr-sub text-hr-muted">{noTotalText(run.hiddenSinceCount)}</p>}
    </div>
    </>
  );
}

/** What the yes does in the books. */
function BooksBefore({ run: { books } }: { run: FullRun }) {
  const text = books && {
    NOT_IN_USE: '', BOOKED: '', NO_ENTRY: '',
    BEFORE_START: 'Your books start later, so this run makes no entry.',
    NOTHING: NOTHING_IN_BOOKS,
    WILL_BOOK: `With your yes the run goes into the books on ${longDay(books.day)}. Later each payment is an entry of its own: whoever can open the books sees its amount, but no name.`,
  }[books.state];
  return text ? <p className="hr-sub text-hr-muted">{text}</p> : null;
}

/** What nobody could compare. */
function Limits({ run, check: { comparedWith, unread } }: { run: FullRun; check: RunCheck }) {
  // Of the same kind: the Owner's own run is compared with the own one of the month before.
  const [ofHr, all] = [usePayrollRuns(!run.ownerOnly).data, useAllPayrollRuns(!!run.ownerOnly).data];
  const runs = run.ownerOnly ? all?.filter((one) => one.ownerOnly && !isOtherRun(one)) : ofHr;
  const before = addMonths(monthOf(run), -1);
  return (
    <>
      {unread > 0 && <Banner tone="warning" title={`The bank or ID numbers of ${peopleText(unread)} could not be read, so nobody can say whether two people share one.`} />}
      {/* Nothing is compared for a leaver or an extra run. */}
      {comparedWith === null && runs && !isOtherRun(run) && (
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
            // A part without a kind or a shop without a place can be put right by HR, whoever has the point.
            const isMine = isOwn({ id: point.employeeId ?? undefined }) && ['/hr/employees/', '/hr/payroll/opening', 'part=Inputs'].some((page) => point.link?.includes(page));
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

function Point({ point: { name: person, text, link }, isLinked, isNew, action, children }: PointProps) {
  // Without a person it is about the books.
  const name = person ?? 'Books';
  return (
    <li className="border-t border-hr-pressed px-4 py-3 first:border-t-0">
      {/* Names the check box, which says the same for every point. */}
      <div role="group" aria-label={`${name}: ${text}`} className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 basis-[280px]">
          <p className="break-words">
            {isLinked && link ? <TextLink to={link}>{name}</TextLink> : <span className="hr-sub-strong">{name}</span>}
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
