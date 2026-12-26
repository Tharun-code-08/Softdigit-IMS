import { useState, type ReactNode } from 'react';
import { useLeaveRequest, type LeaveDetail, type LeaveStep } from '@/hooks/use-leave-requests';
import { activeSupportSessionId } from '@/lib/support-session';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { stampText } from '../attendance/clock';
import { formatDate, formatDay } from '../data/dates';
import { useIsOwnRecord } from '../door/use-hr-can';
import { Badge, Button, DetailList, DetailRow, Note } from '../ui/basics';
import { companyToday } from '../payroll/payroll-format';
import { Drawer } from '../ui/dialogs';
import { Loaded } from '../ui/page';
import { CancelLeaveDialog, NewDatesDialog, TakeOutDialog } from './ChangeLeaveDialogs';
import { datesText, daysText, notCountedText, openDays, OWN_LEAVE, periodText, stepText, takenText } from './leave-text';
import { LEAVE_STATUS } from './LeaveTable';

/** One leave: its days, what happened to it, and who else is away. */
export function LeaveDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const query = useLeaveRequest(id);
  const [asking, setAsking] = useState<'DATES' | 'TAKE_OUT' | 'CANCEL' | null>(null);
  const leave = query.data;
  const isOwn = useIsOwnRecord(leave && { id: leave.employeeId });
  const close = () => setAsking(null);
  return (
    <Drawer
      wide
      title={leave?.name ?? 'Leave'}
      subtitle={leave && [leave.employeeCode, leave.designation, leave.shop?.name].filter(Boolean).join(', ')}
      onClose={onClose}
      footer={<Button look="secondary" onClick={onClose}>Close</Button>}
    >
      <Loaded query={query}>
        {(data) => {
          const window_ = { leave: data, read: query.refetch, onClose: close };
          const isOpen = data.canChange && data.status === 'APPROVED';
          // The only day of a leave goes with the leave.
          const hasSingleDays = new Set(data.halves.map(({ date }) => date)).size > 1 && openDays(data, isOwn ? companyToday() : null).length > 0;
          return (
            <>
              <NotUpToDate query={query} />
              <div className="flex flex-wrap items-center gap-3"><p className="hr-headline">{data.type.name}, {periodText(data)}</p><Badge status={LEAVE_STATUS[data.status]} /></div>
              {isOpen && (
                <div className="flex flex-wrap gap-2">
                  <Button size="small" icon="edit" onClick={() => setAsking('DATES')}>New dates</Button>
                  {hasSingleDays && <Button look="secondary" size="small" onClick={() => setAsking('TAKE_OUT')}>Take days out</Button>}
                  <Button look="danger" size="small" onClick={() => setAsking('CANCEL')}>Cancel leave</Button>
                </div>
              )}
              <WhyFixed leave={data} isOwn={isOwn} />
              <Facts leave={data} />
              <Days leave={data} />
              <Steps steps={data.steps} />
              <Others leave={data} />
              {asking === 'DATES' && <NewDatesDialog {...window_} />}
              {asking === 'TAKE_OUT' && <TakeOutDialog {...window_} isOwn={isOwn} />}
              {asking === 'CANCEL' && <CancelLeaveDialog {...window_} />}
            </>
          );
        }}
      </Loaded>
    </Drawer>
  );
}

/** What cannot change here, and why. The rest can, so it also stands beside the buttons. */
function WhyFixed({ leave: { status, canChange, from, firstOpenDay }, isOwn }: { leave: LeaveDetail; isOwn: boolean }) {
  if (status === 'CANCELLED') return null;
  if (!canChange && activeSupportSessionId()) return <Note icon="lock">You can look at this leave, but not change it.</Note>;
  if (!canChange || isOwn) return <Note icon="lock">{OWN_LEAVE}</Note>;
  return from < firstOpenDay && <Note icon="lock">Days before {formatDate(firstOpenDay)} can no longer change.</Note>;
}

function Facts({ leave }: { leave: LeaveDetail }) {
  const { reason, status, left, notCounted, takenOut } = leave;
  return (
    <DetailList>
      {status === 'APPROVED' && <DetailRow label="Takes">{takenText(leave)}</DetailRow>}
      {left !== null && <DetailRow label="Left now">{daysText(left)}</DetailRow>}
      <DetailRow label="Reason"><span className="wrap-anywhere">{reason}</span></DetailRow>
      {notCounted.length > 0 && <DetailRow label="Not counted">{notCountedText(notCounted)}</DetailRow>}
      {takenOut.length > 0 && <DetailRow label="Taken out">{datesText(takenOut)}</DetailRow>}
    </DetailList>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return <section aria-label={title}><h3 className="hr-headline">{title}</h3><div className="mt-2">{children}</div></section>;
}
const LINE = 'border-t border-hr-pressed py-3 first:border-t-0';

/** Each day that counts, and whether it is paid. */
function Days({ leave: { halves } }: { leave: LeaveDetail }) {
  if (halves.length === 0) return null;
  const dates = [...new Set(halves.map(({ date }) => date))];
  const textOf = (date: string) => {
    const [one, two] = halves.filter((half) => half.date === date).map(({ half, paid }) => ({ half, paid: paid ? 'paid' : 'unpaid' }));
    if (!two) return `${one.half === 'FIRST' ? 'First' : 'Second'} half, ${one.paid}`;
    return one.paid === two.paid ? one.paid.replace(/^./, (letter) => letter.toUpperCase()) : `First half ${one.half === 'FIRST' ? one.paid : two.paid}, second half ${one.half === 'FIRST' ? two.paid : one.paid}`;
  };
  return (
    <Part title="Days">
      <ul aria-label="Days of leave" tabIndex={0} className="hr-sub max-h-60 overflow-y-auto">
        {dates.map((date) => <li key={date} className={`flex justify-between gap-4 ${LINE}`}><span>{formatDay(date)}</span><span className="text-hr-muted">{textOf(date)}</span></li>)}
      </ul>
    </Part>
  );
}

const whoText = ({ kind, by }: LeaveStep) => by ?? (kind === 'RECOUNTED' ? 'By the system' : 'A former user');

function Steps({ steps }: { steps: LeaveStep[] }) {
  return (
    <Part title="What happened">
      <ol className="hr-sub">
        {steps.map((step, index) => (
          <li key={index} className={LINE}>
            <p className="font-semibold">{stepText(step)}</p>
            <p className="hr-foot text-hr-muted">{whoText(step)}, {stampText(step.at)}</p>
            {step.comment && <p className="hr-foot wrap-anywhere">“{step.comment}”</p>}
            {step.before && <p className="hr-foot">Before: {periodText(step.before)}, {takenText(step.before)}</p>}
          </li>
        ))}
      </ol>
    </Part>
  );
}

function Others({ leave: { away, past } }: { leave: LeaveDetail }) {
  return (
    <>
      <Part title="Also on leave in this shop">
        {away.length === 0 ? <p className="hr-sub text-hr-muted">Nobody on these days.</p> : (
          <ul className="hr-sub">{away.map(({ employeeId, name, dates }) => <li key={employeeId} className={LINE}><span className="font-semibold">{name}</span>: {datesText(dates)}</li>)}</ul>
        )}
      </Part>
      {past.length > 0 && (
        <Part title="Earlier leave">
          <ul className="hr-sub">
            {past.map((one) => <li key={one.id} className={LINE}>{one.type.name}, {periodText(one)}: {one.status === 'CANCELLED' ? 'cancelled' : daysText(one.days)}</li>)}
          </ul>
        </Part>
      )}
    </>
  );
}
