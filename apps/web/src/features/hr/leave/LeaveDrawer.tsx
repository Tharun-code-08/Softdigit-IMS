import { useState } from 'react';
import { useLeaveRequest, type LeaveDetail, type LeaveStep } from '@/hooks/use-leave-requests';
import { activeSupportSessionId } from '@/lib/support-session';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { stampText } from '../attendance/clock';
import { formatDate, formatRange } from '../data/dates';
import { useIsOwnRecord } from '../door/use-hr-can';
import { Badge, Button, DetailList, DetailRow, Note, TextLink } from '../ui/basics';
import { Drawer } from '../ui/dialogs';
import { Loaded } from '../ui/page';
import { CancelLeaveDialog, NewDatesDialog, openDays, TakeOutDialog, type ChangeProps } from './ChangeLeaveDialogs';
import { datesText, daysText, LEAVE_STATUS, notCountedText, OWN_DAYS, stepText, takesText } from './leave-text';

const WINDOWS = { DATES: NewDatesDialog, TAKE_OUT: TakeOutDialog, CANCEL: CancelLeaveDialog } satisfies Record<string, (props: ChangeProps) => React.ReactNode>;

/** One leave of one person: what it takes, what happened to it, and who else is away then. */
export function LeaveDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const query = useLeaveRequest(id);
  const [asking, setAsking] = useState<keyof typeof WINDOWS | null>(null);
  const leave = query.data;
  const Window = asking && WINDOWS[asking];
  return (
    <Drawer
      wide
      title={leave?.name ?? 'One leave'}
      subtitle={leave && [leave.employeeCode, leave.designation, leave.shop?.name].filter(Boolean).join(', ')}
      onClose={onClose}
      footer={(
        <>
          <Button look="secondary" onClick={onClose}>Close</Button>
          {leave?.canChange && (
            <>
              <Button look="danger" onClick={() => setAsking('CANCEL')}>Cancel leave</Button>
              {openDays(leave).length > 0 && <Button look="secondary" onClick={() => setAsking('TAKE_OUT')}>Take days out</Button>}
              <Button icon="calendar" onClick={() => setAsking('DATES')}>New dates</Button>
            </>
          )}
        </>
      )}
    >
      <Loaded query={query}>
        {(data) => (
          <>
            <NotUpToDate query={query} />
            <Panel leave={data} />
            {Window && <Window leave={data} read={query.refetch} onClose={() => setAsking(null)} />}
          </>
        )}
      </Loaded>
    </Drawer>
  );
}

function Panel({ leave }: { leave: LeaveDetail }) {
  const { employeeId, type, status, days, unpaidDays, left, notCounted, takenOut, reason, steps, away, past } = leave;
  const isApproved = status === 'APPROVED';
  const fixed = useWhyFixed(leave);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <p className="hr-body-medium min-w-0 flex-1 break-words">{type.name}, {datesText(leave)}</p>
        <Badge status={LEAVE_STATUS[status]} />
      </div>
      {fixed && <Note icon="lock">{fixed}</Note>}
      <DetailList>
        {isApproved && <DetailRow label="Paid">{daysText(days - unpaidDays)}</DetailRow>}
        {isApproved && unpaidDays > 0 && <DetailRow label="Unpaid">{daysText(unpaidDays)}</DetailRow>}
        {notCounted.length > 0 && <DetailRow label="Not counted">{notCountedText(notCounted)}</DetailRow>}
        {takenOut.length > 0 && <DetailRow label="Taken out">{takenOut.map((day) => formatRange(day, day)).join(', ')}</DetailRow>}
        {left !== null && <DetailRow label={`${type.shortName}: left`}>{daysText(left)}</DetailRow>}
        <DetailRow label="Reason"><span className="wrap-anywhere">{reason}</span></DetailRow>
      </DetailList>
      <section aria-label="What happened">
        <h3 className="hr-headline">What happened</h3>
        <ul className="hr-sub mt-2">{steps.map((step, index) => <Step key={index} step={step} />)}</ul>
      </section>
      {isApproved && (
        <section aria-label="Who else is on leave">
          <h3 className="hr-headline">Who else of the shop is on leave</h3>
          {away.length === 0 ? <p className="hr-sub mt-2 text-hr-muted">Nobody on these days.</p> : (
            <ul className="hr-sub mt-2">{away.map(({ employeeId: id, name, dates }) => <li key={id} className="break-words py-1"><span className="font-semibold">{name}</span>: {dates.map((day) => formatRange(day, day)).join(', ')}</li>)}</ul>
          )}
        </section>
      )}
      {past.length > 0 && (
        <section aria-label="Other leave">
          <h3 className="hr-headline">Other leave of {leave.name}</h3>
          <ul className="hr-sub mt-2">{past.map((one) => <li key={one.id} className="break-words py-1">{one.type.name}, {datesText(one)}: {one.status === 'CANCELLED' ? 'cancelled' : takesText(one)}</li>)}</ul>
        </section>
      )}
      <TextLink to={`/hr/employees/${employeeId}?tab=leave`} className="self-start">All leave and balances</TextLink>
    </>
  );
}

function Step({ step }: { step: LeaveStep }) {
  const { kind, at, by, comment, before } = step;
  return (
    <li className="border-t border-hr-pressed py-3 first:border-t-0">
      <p className="font-semibold">{stepText(step)}</p>
      {before && kind !== 'CANCELLED' && <p>Before: {datesText(before)}, {takesText(before)}</p>}
      {comment && <p className="wrap-anywhere">“{comment}”</p>}
      {/* What the server counted again has no name. */}
      <p className="hr-foot text-hr-muted">{[kind === 'RECOUNTED' ? 'The balance, the roster or a holiday changed' : by ?? 'A former user', stampText(at)].join(', ')}</p>
    </li>
  );
}

/** Why there are no buttons, or not for every day. Null: nothing to say. */
function useWhyFixed({ employeeId, status, canChange, to, firstOpenDay }: LeaveDetail): string | null {
  const isOwn = useIsOwnRecord({ id: employeeId });
  if (status === 'CANCELLED') return null;
  if (activeSupportSessionId()) return 'You can look at this leave, but not change it.';
  if (to < firstOpenDay) return `Leave that ended before ${formatDate(firstOpenDay)} stays as it is.`;
  return isOwn || !canChange ? OWN_DAYS : null;
}
