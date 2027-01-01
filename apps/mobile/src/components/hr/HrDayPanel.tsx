import type { ReactNode } from 'react';
import { router } from 'expo-router';
import { DetailField } from '@/components/DetailField';
import { HrDayLine } from '@/components/hr/HrDayLine';
import { HrDayResults } from '@/components/hr/HrDayResults';
import { HrExtraSection } from '@/components/hr/HrExtraSection';
import { HrButtons, HrItem, HrLocked, HrSection, HrStatuses, HrText } from '@/components/hr/HrParts';
import { HrPunchItem } from '@/components/hr/HrPunchItem';
import { Button } from '@/components/ui';
import { useHrLeaveOn } from '@/hooks/use-hr-setup';
import { askedText, recordedText } from '@/lib/hr/approval-text';
import type { AskedCorrection, Correction, Day, PersonDay, Punch } from '@/lib/hr/attendance-types';
import { WAYS } from '@/lib/hr/check-in-text';
import { companyToday, stampText, timeOn } from '@/lib/hr/clock';
import { formatDay, formatMonth } from '@/lib/hr/dates';
import { leavesOf, minutesRows, toKeep, whyFixed, type DayAsk } from '@/lib/hr/day-panel';
import { dayLineOf } from '@/lib/hr/day-line';
import { canKeepDay, canKeepLeave, faceProblem, flagsOf, handText, leaveName, lengthText, REASON, reasonsOf, shiftText, workedText } from '@/lib/hr/day-text';
import { EXTRA_FROM } from '@/lib/hr/extra-text';
import { employeePath } from '@/lib/hr/hr-links';
import { leavePage, monthPage, permissionPage, rosterPage } from '@/lib/hr/hr-pages';
import { OWN_LEAVE, withPart } from '@/lib/hr/leave-text';
import { openHrAddress } from '@/lib/hr/open-page';

type Props = {
  person: PersonDay;
  /** False while the plan has ended: then the day is only shown. */
  mayChange: boolean;
  /** Something about this day is being sent. */
  busy: boolean;
  /** Opens a window. */
  onAsk: (ask: DayAsk) => void;
  /** These are sent at once. */
  onAccept: (punch: Punch) => void;
  onConfirmEnd: (time: string) => void;
  onKeepCorrection: (correction: Correction) => void;
  onRefused: (about: string, problem: string) => void;
};

/** One day of one person: what the phone sent, what HR changed, and everything that can be done about it. The website's attendance/DayDrawer. */
export function HrDayPanel({ person, mayChange, busy, onAsk, onAccept, onConfirmEnd, onKeepCorrection, onRefused }: Props) {
  const { name, day, waiting, request } = person;
  const canChange = person.canChange && mayChange;
  const reasons = reasonsOf(day);
  const isLookedAt = waiting || day.closedAt !== null || day.corrected !== null;
  const leaveOn = useHrLeaveOn().data;
  const leaveFrom = leaveOn?.available ? leaveOn.from : null;
  const kept = toKeep(day.corrected);
  const keptName = day.corrected?.lookAgain === 'TIMES_AFTER_RESULT' ? 'result' : 'correction';
  // Whoever is in HR plans the own leave there, and not on the day.
  const isOwnToCome = !person.canChange && Boolean(day.leave) && day.date > companyToday();
  // A day off and a holiday take no leave.
  const mayMarkLeave = canChange && leaveFrom !== null && day.date >= leaveFrom && !day.leave && (day.kind === 'SHIFT' || day.kind === 'NO_SHIFT') && !day.holiday;
  const line = dayLineOf(day);
  /** Its month is closed, and something about the day came since. */
  const closedMonth = day.locked?.changed ? day.locked.month : null;

  function decide(punch: Punch, yes: boolean) {
    // The others may have been refused at first, and then the server asks for a reason.
    if (yes && (punch.state === 'TO_CHECK' || punch.state === 'COUNTED')) onAccept(punch);
    else onAsk({ what: 'DECIDE', punch, yes });
  }

  return (
    <>
      <HrSection>
        <HrText tone="strong">{formatDay(day.date)}</HrText>
        {/* Also the name: the bar on top cuts a long one off. */}
        <HrText tone="muted">{[name, person.employeeCode, person.designation, person.shop?.name ?? 'No shop'].filter(Boolean).join(' · ')}</HrText>
        <HrDayResults day={day} />
        {isLookedAt ? <HrStatuses statuses={flagsOf(person)} /> : null}
        {line ? <HrDayLine line={line} /> : null}
      </HrSection>

      {reasons.length > 0 ? (
        <HrSection title="HR has to look at this day" warning>
          {reasons.map((reason) => <HrText key={reason}>{REASON[reason]}</HrText>)}
          {canChange && day.corrected?.lookAgain && kept ? (
            <>
              <Button label={`Keep the ${keptName}`} size="sm" fullWidth={false} disabled={busy} onPress={() => onKeepCorrection(kept)} />
              <HrText tone="muted">{`Or change the day again, or undo the ${keptName}.`}</HrText>
            </>
          ) : null}
          {canChange && canKeepDay(day) && !request ? <Button label="Keep the day" size="sm" fullWidth={false} disabled={busy} onPress={() => onAsk({ what: 'KEEP' })} /> : null}
        </HrSection>
      ) : null}

      {day.leave ? (
        <HrSection title="Leave">
          <LeaveLines day={day} />
          {canChange ? (
            <HrButtons>
              {leaveFrom !== null ? leavesOf(day).map(({ requestId, part }) => (
                <Button key={requestId} label={withPart('Take the leave back', part)} variant={reasons.includes('CAME_ON_LEAVE') ? 'primary' : 'secondary'} size="sm" fullWidth={false} disabled={busy} onPress={() => onAsk({ what: 'TAKE_LEAVE_BACK', requestId })} />
              )) : null}
              {canKeepLeave(day) ? <Button label="Keep the leave" variant="secondary" size="sm" fullWidth={false} disabled={busy} onPress={() => onAsk({ what: 'KEEP_LEAVE' })} /> : null}
            </HrButtons>
          ) : null}
          {isOwnToCome && leaveFrom !== null ? leavesOf(day).map(({ requestId, part }) => (
            <Button key={requestId} label={withPart('Open the leave', part)} variant="ghost" size="sm" fullWidth={false} onPress={() => router.push(leavePage(requestId))} />
          )) : null}
        </HrSection>
      ) : null}

      {mayMarkLeave ? <Button label="Mark leave" icon="sunny-outline" variant="secondary" size="sm" fullWidth={false} disabled={busy} onPress={() => onAsk({ what: 'RECORD_LEAVE' })} /> : null}
      {request ? <AskedFor request={request} date={day.date} busy={busy} onAnswer={canChange ? (yes) => onAsk({ what: 'REQUEST', request, yes }) : undefined} /> : null}
      {day.closedAt || reasons.includes('END') ? <End person={person} canChange={canChange} busy={busy} onConfirm={onConfirmEnd} onTake={(punch) => decide(punch, true)} onEnter={() => onAsk({ what: 'TIMES' })} /> : null}
      {person.extra ? <HrExtraSection person={person} extra={person.extra} mayDecide={mayChange && person.extra.canDecide && !day.locked} busy={busy} onAsk={(ask) => onAsk({ what: 'EXTRA', ask })} /> : null}

      <HrSection title="From the phone">
        {day.punches.length === 0 ? <HrText tone="muted">Nothing came from the phone for this day.</HrText> : null}
        {day.punches.length > 0 && person.mayOpenPhotos ? <HrText tone="muted">Each time a photo or a map point is opened is recorded.</HrText> : null}
        {day.punches.map((punch, index) => (
          <HrItem key={punch.id} first={index === 0}>
            <HrPunchItem punch={punch} date={day.date} name={name} mayOpenPhotos={person.mayOpenPhotos} busy={busy} onRefused={onRefused} onDecide={canChange ? (yes) => decide(punch, yes) : undefined} />
          </HrItem>
        ))}
      </HrSection>
      <HrSection title="Changed by HR">
        <Corrections day={day} busy={busy} onUndo={canChange ? (correction, text) => onAsk({ what: 'UNDO', correction, text }) : undefined} />
      </HrSection>

      {closedMonth ? (
        <HrSection title="Something came after this day was closed" warning>
          <HrText>It changes nothing by itself. Under Month close you open the month again, or change the paid day where it is paid. Or keep the day as it was closed.</HrText>
          <HrButtons>
            {!person.isOwn && mayChange ? <Button label="Keep the day" size="sm" fullWidth={false} disabled={busy} onPress={() => onAsk({ what: 'KEEP_LOCKED' })} /> : null}
            <Button label="Month close" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Open the month close of ${formatMonth(closedMonth)}`} onPress={() => openHrAddress(`/hr/month-close?month=${closedMonth}`)} />
          </HrButtons>
        </HrSection>
      ) : null}
      {!person.canChange ? <HrLocked>{day.locked ? `${formatMonth(day.locked.month)} is closed. This is the day as it was then.` : isOwnToCome ? OWN_LEAVE : whyFixed(day.date, companyToday())}</HrLocked> : null}

      {person.canChange && !mayChange ? <HrLocked>Your workspace is read-only, so this day cannot be changed.</HrLocked> : null}

      <Facts day={day} withTimes={line === null} hasExtra={Boolean(person.extra && (person.extra.exempt || day.date >= EXTRA_FROM))} />
      {/* A month that has not begun has nothing to show. */}
      {day.date.slice(0, 7) <= companyToday().slice(0, 7) ? <Button label="Open the month" icon="calendar-outline" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Open the month of ${name}`} onPress={() => router.push(monthPage({ employeeId: person.employeeId, date: day.date }))} /> : null}
      <Button label="Open the roster" icon="calendar-number-outline" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Open the roster of ${name}`} onPress={() => router.push(rosterPage({ employeeId: person.employeeId, name, date: day.date }))} />
      <Button label="Change history" icon="time-outline" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Change history of ${name}`} onPress={() => openHrAddress(employeePath(person.employeeId, 'history'))} />
    </>
  );
}

function LeaveLines({ day: { leave } }: { day: Day }) {
  const { first, second } = leave ?? {};
  if (first && second && first.requestId === second.requestId && first.paid === second.paid) return <HrText tone="strong">{leaveName(first)}</HrText>;
  return (
    <>
      {first ? <HrText tone="strong">{withPart(leaveName(first), 'FIRST')}</HrText> : null}
      {second ? <HrText tone="strong">{withPart(leaveName(second), 'SECOND')}</HrText> : null}
    </>
  );
}

function AskedFor({ request, date, busy, onAnswer }: { request: AskedCorrection; date: string; busy: boolean; onAnswer?: (yes: boolean) => void }) {
  return (
    <HrSection title={`Asks for a correction: ${askedText(date, request)}`}>
      <HrText>{`Recorded when they asked: ${recordedText(date, request.recorded)}`}</HrText>
      <HrText>{`“${request.reason}”`}</HrText>
      <HrText tone="muted">{`Sent ${stampText(request.askedAt)}`}</HrText>
      {onAnswer ? (
        <HrButtons>
          <Button label="Reject" variant="secondary" size="sm" fullWidth={false} disabled={busy} accessibilityLabel="Reject the request" onPress={() => onAnswer(false)} />
          <Button label="Approve" size="sm" fullWidth={false} disabled={busy} accessibilityLabel="Approve the request" onPress={() => onAnswer(true)} />
        </HrButtons>
      ) : null}
    </HrSection>
  );
}

type EndProps = { person: PersonDay; canChange: boolean; busy: boolean; onConfirm: (time: string) => void; onTake: (checkOut: Punch) => void; onEnter: () => void };

/** The end of the work: closed automatically, or between two times. */
function End({ person: { day, request, forgottenThisMonth }, canChange, busy, onConfirm, onTake, onEnter }: EndProps) {
  const { date, closedAt, checkOut, endOpen } = day;
  const automatic = closedAt ? timeOn(date, closedAt) : null;
  const sent = checkOut ? day.punches.find((punch) => punch.kind === 'OUT' && punch.time === checkOut) : undefined;
  const refused = day.punches.filter(({ kind, state }) => kind === 'OUT' && state === 'REFUSED');
  const buttons: ReactNode[] = [];
  if (canChange && endOpen && !request) {
    if (closedAt) buttons.push(<Button key="confirm" label={`Confirm ${automatic}`} size="sm" fullWidth={false} disabled={busy} onPress={() => onConfirm(closedAt)} />);
    if (sent) buttons.push(<Button key="take" label={`Take the check-out, ${timeOn(date, sent.time)}`} variant={closedAt ? 'secondary' : 'primary'} size="sm" fullWidth={false} disabled={busy} onPress={() => onTake(sent)} />);
    for (const punch of refused) buttons.push(<Button key={punch.id} label={`Accept the check-out, ${timeOn(date, punch.time)}`} variant="secondary" size="sm" fullWidth={false} disabled={busy} onPress={() => onTake(punch)} />);
    buttons.push(<Button key="enter" label="Enter the real time" variant="secondary" size="sm" fullWidth={false} disabled={busy} onPress={onEnter} />);
  }
  return (
    <HrSection title="End of the work">
      {automatic ? <HrText tone="strong">{`Closed automatically at ${automatic}, ${day.leave?.second ? 'when the leave starts' : 'the end of the shift'}.${endOpen ? '' : ' HR confirmed this time.'}`}</HrText> : null}
      {sent ? <HrText>{`The phone sent a check-out at ${timeOn(date, sent.time)}.`}</HrText> : null}
      {refused.map((punch) => <HrText key={punch.id}>{`A check-out at ${timeOn(date, punch.time)} ${faceProblem(punch) ? `does not count: ${faceProblem(punch)}.` : 'was refused at the phone.'}`}</HrText>)}
      {closedAt ? <HrText tone="muted">{`Check-outs forgotten in ${formatMonth(date.slice(0, 7))}: ${forgottenThisMonth}`}</HrText> : null}
      {canChange && endOpen && request ? <HrText>Decide the request first.</HrText> : null}
      {buttons.length > 0 ? <HrButtons>{buttons}</HrButtons> : null}
    </HrSection>
  );
}

const whoAndWhen = ({ by, at }: { by: string | null; at: string }) => `${by ?? 'a former user'}, ${stampText(at)}`;

/** What HR changed about the day, by whom and why, and that it was left as it is. */
function Corrections({ day: { date, corrected, kept }, busy, onUndo }: { day: Day; busy: boolean; onUndo?: (correction: Correction, text: string) => void }) {
  const { times = null, result = null } = corrected ?? {};
  const typed = times ? [times.checkIn && `Check-in set to ${timeOn(date, times.checkIn)}`, times.checkOut && `Check-out set to ${timeOn(date, times.checkOut)}`].filter(Boolean).join('. ') : '';
  const resultText = result ? `Result set to: ${handText(result)}` : '';
  const undo = (correction: Correction, text: string) =>
    onUndo ? <Button label="Undo" variant="secondary" size="sm" fullWidth={false} disabled={busy} accessibilityLabel={`Undo: ${text}`} onPress={() => onUndo(correction, text)} /> : null;
  if (!typed && !result && !kept) return <HrText tone="muted">Nothing.</HrText>;
  const request = times?.request;
  return (
    <>
      {times && typed ? (
        <HrItem first>
          <HrText tone="strong">{typed}</HrText>
          {/* Then the reason is what the person wrote, not HR. */}
          <HrText>{`${request ? `Asked for by the person: ${askedText(date, request)}. ` : ''}“${times.reason}”`}</HrText>
          <HrText tone="muted">{request ? `Approved by ${whoAndWhen(request)}` : `By ${whoAndWhen(times)}`}</HrText>
          {request?.comment ? <HrText>{`Answer: “${request.comment}”`}</HrText> : null}
          {request?.kept ? <HrText tone="muted">{`Kept by ${whoAndWhen(times)}`}</HrText> : null}
          {undo(times, typed)}
        </HrItem>
      ) : null}
      {result ? (
        <HrItem first={!typed}>
          <HrText tone="strong">{resultText}</HrText>
          <HrText>{`“${result.reason}”`}</HrText>
          <HrText tone="muted">{`By ${whoAndWhen(result)}`}</HrText>
          {undo(result, resultText)}
        </HrItem>
      ) : null}
      {kept ? (
        <HrItem first={!typed && !result}>
          <HrText tone="strong">Kept as it is</HrText>
          <HrText>{`“${kept.reason}”`}</HrText>
          <HrText tone="muted">{`By ${whoAndWhen(kept)}`}</HrText>
        </HrItem>
      ) : null}
    </>
  );
}

/** `withTimes`: no line above shows when they came and went. `hasExtra`: the part about extra time says everything about it. */
function Facts({ day, withTimes, hasExtra }: { day: Day; withTimes: boolean; hasExtra: boolean }) {
  const { date, shift, shop, way, workFrom, workTo, checkIn, checkOut, permissions = [] } = day;
  return (
    <HrSection title="The day">
      <DetailField label="Shift" value={shiftText(day)} />
      {shift && day.holiday ? <DetailField label="Holiday" value={day.holiday} /> : null}
      {shift?.restFrom ? <DetailField label="Rest" value={`${shift.restFrom} to ${shift.restTo}`} /> : null}
      {day.leave && workFrom && workTo ? <DetailField label="Work without the leave" value={`${timeOn(date, workFrom)} to ${timeOn(date, workTo)}`} /> : null}
      {withTimes && checkIn ? <DetailField label="In" value={timeOn(date, checkIn)} /> : null}
      {withTimes && checkOut ? <DetailField label="Out" value={timeOn(date, checkOut)} /> : null}
      <DetailField label="Shop" value={shop?.name ?? 'None'} />
      {way !== 'PHONE' ? <DetailField label="Way of checking in" value={WAYS[way].title} /> : null}
      <DetailField label="Worked" value={workedText(day)} />
      {minutesRows(day, hasExtra).map(([label, minutes]) => <DetailField key={label} label={label} value={lengthText(minutes)} />)}
      {permissions.map(({ requestId, from, to }) => (
        <Button key={requestId} label={`Permission, ${from} to ${to}`} icon="time-outline" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Open the permission, ${from} to ${to}`} onPress={() => router.push(permissionPage(requestId))} />
      ))}
    </HrSection>
  );
}
