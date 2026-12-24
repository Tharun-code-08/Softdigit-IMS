import type { Punch } from '@/hooks/use-attendance';
import { Badge, Button } from '../ui/basics';
import { stampText, timeOn } from './clock';
import { hasPoint, isPhotoComing, MARK, placeText, PUNCH_STATE, punchName } from './day-text';
import { ViewPhoto } from './ViewPhoto';

type PunchItemProps = {
  punch: Punch;
  date: string;
  name: string;
  mayOpenPhotos: boolean;
  /** Left out for somebody who may not decide. */
  onDecide?: (verdict: 'ACCEPTED' | 'REJECTED') => void;
  busy: boolean;
};

/** One check-in or check-out as the phone sent it, with what HR decided about it. */
export function PunchItem({ punch, date, name, mayOpenPhotos, onDecide, busy }: PunchItemProps) {
  const { state, marks, time, receivedAt, decision, photo } = punch;
  const at = timeOn(date, time);
  const what = `the ${punchName(punch)} at ${at}`;
  return (
    <li className="flex flex-col gap-2 border-t border-hr-pressed py-3 first:border-t-0">
      <p className="hr-body-medium">{punch.kind === 'IN' ? 'In' : 'Out'} {at}</p>
      <div className="flex flex-wrap gap-1"><Badge status={PUNCH_STATE[state]} />{marks.map((mark) => <Badge key={mark} status={MARK[mark]} />)}</div>
      <p className="hr-foot text-hr-muted">{placeText(punch)}</p>
      {marks.includes('SENT_LATER') && <p className="hr-foot text-hr-muted">Tapped {at}, received {timeOn(date, receivedAt)}</p>}
      {decision && (
        <p className="hr-foot wrap-anywhere">
          {state === 'REJECTED' ? 'Rejected' : 'Accepted'} by {decision.by ?? 'a former user'}, {stampText(decision.at)}{decision.reason && `: “${decision.reason}”`}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {mayOpenPhotos && (photo === 'HERE' || hasPoint(punch)) && <ViewPhoto punch={punch} about={`${name}, ${punch.kind === 'IN' ? 'in' : 'out'} ${at}`} />}
        {isPhotoComing(punch) && <span className="hr-foot text-hr-muted">Photo still to come</span>}
        {onDecide && (state === 'TO_CHECK' || state === 'REFUSED' || state === 'REJECTED') && (
          <Button look="secondary" size="small" disabled={busy} aria-label={`Accept ${what}`} onClick={() => onDecide('ACCEPTED')}>Accept</Button>
        )}
        {onDecide && state !== 'REJECTED' && (
          <Button look="danger" size="small" disabled={busy} aria-label={`Reject ${what}`} onClick={() => onDecide('REJECTED')}>Reject</Button>
        )}
      </div>
    </li>
  );
}
