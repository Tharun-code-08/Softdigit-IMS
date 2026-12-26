import { useState } from 'react';
import { usePermission } from '@/hooks/use-hr-permission';
import { activeSupportSessionId } from '@/lib/support-session';
import { stampText } from '../attendance/clock';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { formatDate } from '../data/dates';
import { useHrCan } from '../door/use-hr-can';
import { deciderText, stepBy } from '../leave/leave-text';
import { LEAVE_STATUS } from '../leave/LeaveTable';
import { Badge, Button, DetailList, DetailRow, Note } from '../ui/basics';
import { Drawer } from '../ui/dialogs';
import { Loaded } from '../ui/page';
import { CancelPermissionDialog, NewTimesDialog, PermissionAnswerDialog } from './PermissionDialogs';
import { countText, minutesText, permissionStepText, permissionText, timesText } from './permission-text';

/** One permission: what it takes, and what happened to it. */
export function PermissionDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const query = usePermission(id);
  const [asking, setAsking] = useState<'TIMES' | 'CANCEL' | 'YES' | 'NO' | null>(null);
  const { changePeople } = useHrCan();
  const person = query.data?.person;
  const close = () => setAsking(null);
  return (
    <Drawer
      wide
      title={person?.name ?? 'Permission'}
      subtitle={person && [person.employeeCode, person.designation, person.shop?.name].filter(Boolean).join(', ')}
      onClose={onClose}
      footer={<Button look="secondary" onClick={onClose}>Close</Button>}
    >
      <Loaded query={query}>
        {(data) => {
          const window_ = { permission: data, read: query.refetch, onClose: close };
          const { status, count, waitingFor, onlyOwner, canChange, date, firstOpenDay, reason, steps } = data;
          const mayAnswer = status === 'WAITING' && !onlyOwner && changePeople && !activeSupportSessionId();
          return (
            <>
              <NotUpToDate query={query} />
              <div className="flex flex-wrap items-center gap-3"><p className="hr-headline">{timesText(data)}</p><Badge status={LEAVE_STATUS[status]} /></div>
              {canChange && (
                <div className="flex flex-wrap gap-2">
                  <Button size="small" icon="edit" onClick={() => setAsking('TIMES')}>New times</Button>
                  <Button look="danger" size="small" onClick={() => setAsking('CANCEL')}>Cancel permission</Button>
                </div>
              )}
              {mayAnswer && (
                <div className="flex flex-wrap gap-2">
                  <Button size="small" onClick={() => setAsking('YES')}>Approve</Button>
                  <Button look="danger" size="small" onClick={() => setAsking('NO')}>Reject</Button>
                </div>
              )}
              {status === 'WAITING' && onlyOwner && <Note icon="lock">Only the Owner can decide about this request.</Note>}
              {status === 'APPROVED' && date < firstOpenDay && <Note icon="lock">Days before {formatDate(firstOpenDay)} can no longer change.</Note>}
              <DetailList>
                <DetailRow label={status === 'WAITING' ? 'Would take' : 'Takes'}>{status === 'WAITING' ? countText(count) : permissionText(count)}</DetailRow>
                {waitingFor && <DetailRow label="Waits for">{deciderText(waitingFor)}</DetailRow>}
                <DetailRow label="Reason"><span className="wrap-anywhere">{reason}</span></DetailRow>
              </DetailList>
              <section aria-label="What happened">
                <h3 className="hr-headline">What happened</h3>
                <ol className="hr-sub mt-2">
                  {steps.map((step, index) => (
                    <li key={index} className="border-t border-hr-pressed py-3 first:border-t-0">
                      <p className="font-semibold">{permissionStepText(step)}</p>
                      <p className="hr-foot text-hr-muted">{stepBy({ ...step, before: null }, data.person.name)}, {stampText(step.at)}</p>
                      {step.comment && <p className="hr-foot wrap-anywhere">“{step.comment}”</p>}
                      {step.before && <p className="hr-foot">Before: {timesText(step.before)}, {minutesText(step.before.minutes, step.before.unpaidMinutes)}</p>}
                    </li>
                  ))}
                </ol>
              </section>
              {asking === 'TIMES' && <NewTimesDialog {...window_} />}
              {asking === 'CANCEL' && <CancelPermissionDialog {...window_} />}
              {(asking === 'YES' || asking === 'NO') && <PermissionAnswerDialog permission={data} yes={asking === 'YES'} onClose={close} />}
            </>
          );
        }}
      </Loaded>
    </Drawer>
  );
}
