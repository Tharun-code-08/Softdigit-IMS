import type { useApprovalCounts } from '@/hooks/use-hr-approvals';
import { KIND } from '../approvals/approval-text';
import { Card, CardTitle, LoadProblem, TextLink } from '../ui/basics';
import { Calm, CountRow, LINE } from './home-parts';

export const APPROVALS = '/hr/approvals';
/** Approvals with nothing but what the Owner alone can decide. */
export const FOR_OWNER = `${APPROVALS}?for=owner`;
const pathOf = (kind: keyof typeof KIND) => `${APPROVALS}?kind=${kind}`;

export type Counted = Pick<ReturnType<typeof useApprovalCounts>, 'data' | 'isLoadingError' | 'error' | 'refetch'>;

/** What waits for HR. Its numbers are those of Approvals and add up to the one in the menu. */
export function ToDo({ approvals: { data, isLoadingError, error, refetch }, isOwner }: { approvals: Counted; isOwner: boolean }) {
  if (isLoadingError) return <LoadProblem what="list of what is to do" error={error} onRetry={() => void refetch()} />;
  if (!data) return <div role="status" aria-label="Loading what is to do" className="h-64 animate-pulse rounded-hr-card bg-hr-subtle" />;
  const { total, kinds, forOwner } = data;
  const openDays = (['CHECK_OUT', 'DAY'] as const).filter((kind) => kinds[kind] > 0);
  return (
    <Card aria-label="To do">
      <CardTitle action={<TextLink to={APPROVALS}>Approvals</TextLink>}>To do</CardTitle>
      {total === 0 ? <Calm>Nothing about attendance waits for HR.</Calm> : (
        <ul>
          <CountRow label="Requests waiting for you" count={kinds.CORRECTION} to={pathOf('CORRECTION')} />
          {kinds.LEAVE > 0 && <CountRow label="Requests for leave" count={kinds.LEAVE} to={pathOf('LEAVE')} />}
          {(kinds.PERMISSION ?? 0) > 0 && <CountRow label="Requests for permission" count={kinds.PERMISSION} to={pathOf('PERMISSION')} />}
          <CountRow label="Check-ins to look at" count={kinds.CHECK_IN} to={pathOf('CHECK_IN')} />
          <CountRow label="Days not complete" count={kinds.CHECK_OUT + kinds.DAY} />
          {/* Approvals has these days under two kinds. */}
          {openDays.length > 0 && <li className="hr-sub flex flex-wrap gap-3 px-4 pb-3">{openDays.map((kind) => <TextLink key={kind} to={pathOf(kind)}>{KIND[kind].many}: {kinds[kind]}</TextLink>)}</li>}
          {/* An older server has no number for these two. */}
          {(kinds.EXTRA_TIME ?? 0) > 0 && <CountRow label="Extra time to confirm" count={kinds.EXTRA_TIME} to={pathOf('EXTRA_TIME')} />}
          {(kinds.HOLIDAY_WORK ?? 0) > 0 && <CountRow label="Work on holidays: a choice to enter" count={kinds.HOLIDAY_WORK} to={pathOf('HOLIDAY_WORK')} />}
          {(kinds.AFTER_LOCK ?? 0) > 0 && <CountRow label="Changed after the month was closed" count={kinds.AFTER_LOCK} to={pathOf('AFTER_LOCK')} />}
          <CountRow label="New phones" count={kinds.NEW_PHONE} to={pathOf('NEW_PHONE')} />
          {kinds.NOTICE > 0 && <CountRow label="Do not agree to the privacy notice, and check in by phone" count={kinds.NOTICE} to={pathOf('NOTICE')} />}
          {!isOwner && forOwner > 0 && <li className={`${LINE} hr-sub px-4 py-3 text-hr-muted`}><TextLink to={FOR_OWNER}>{forOwner} of these</TextLink> {forOwner === 1 ? 'waits' : 'wait'} for the Owner.</li>}
        </ul>
      )}
    </Card>
  );
}
