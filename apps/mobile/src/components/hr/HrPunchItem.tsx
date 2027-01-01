import { HrPunchPhoto } from '@/components/hr/HrPunchPhoto';
import { HrButtons, HrStatuses, HrText } from '@/components/hr/HrParts';
import { Button } from '@/components/ui';
import type { Punch } from '@/lib/hr/attendance-types';
import { stampText, timeOn } from '@/lib/hr/clock';
import { hasPoint, isPhotoComing, markStatus, placeText, punchName, punchStatus } from '@/lib/hr/day-text';

type Props = {
  punch: Punch;
  date: string;
  /** Whose it is. */
  name: string;
  mayOpenPhotos: boolean;
  /** Left out for somebody who may not decide. */
  onDecide?: (yes: boolean) => void;
  busy: boolean;
  onRefused: (about: string, problem: string) => void;
};

/** One check-in or check-out as the phone sent it, with what HR decided about it. */
export function HrPunchItem({ punch, date, name, mayOpenPhotos, onDecide, busy, onRefused }: Props) {
  const { kind, state, marks, time, receivedAt, decision, photo } = punch;
  const at = timeOn(date, time);
  const what = `the ${punchName(punch)} at ${at}`;
  return (
    <>
      <HrText tone="strong">{`${kind === 'IN' ? 'In' : 'Out'} ${at}`}</HrText>
      <HrStatuses statuses={[punchStatus(punch), ...marks.map(markStatus)]} />
      <HrText tone="muted">{placeText(punch)}</HrText>
      {marks.includes('SENT_LATER') ? <HrText tone="muted">{`Tapped ${at}, received ${timeOn(date, receivedAt)}`}</HrText> : null}
      {decision ? <HrText>{`${state === 'REJECTED' ? 'Rejected' : 'Accepted'} by ${decision.by ?? 'a former user'}, ${stampText(decision.at)}${decision.reason ? `: “${decision.reason}”` : ''}`}</HrText> : null}
      {isPhotoComing(punch) ? <HrText tone="muted">Photo still to come</HrText> : null}
      <HrButtons>
        {mayOpenPhotos && (photo === 'HERE' || hasPoint(punch)) ? <HrPunchPhoto punch={punch} about={`${name}, ${kind === 'IN' ? 'in' : 'out'} ${at}`} onRefused={onRefused} /> : null}
        {onDecide && state !== 'REJECTED' ? <Button label="Reject" variant="secondary" size="sm" fullWidth={false} disabled={busy} accessibilityLabel={`Reject ${what}`} onPress={() => onDecide(false)} /> : null}
        {onDecide && (state === 'TO_CHECK' || state === 'REFUSED' || state === 'REJECTED') ? <Button label="Accept" size="sm" fullWidth={false} disabled={busy} accessibilityLabel={`Accept ${what}`} onPress={() => onDecide(true)} /> : null}
      </HrButtons>
    </>
  );
}
