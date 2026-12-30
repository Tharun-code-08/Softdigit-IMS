import { useState, type ReactNode } from 'react';
import type { Approval } from '@/hooks/use-hr-approvals';
import { useLeaveFrom } from '@/hooks/use-leave';
import {
  useConfirmEnds, useDecidePunches, useKeepCorrection, usePersonDay, useUndoCorrection, type AskedCorrection, type Corrected, type Day, type DayLeave, type PersonDay, type Punch, type Results,
} from '@/hooks/use-attendance';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { AnswerDialog } from '../approvals/AnswerDialog';
import { askedText, recordedText } from '../approvals/approval-text';
import { addMonths, formatDay, formatMonth } from '../data/dates';
import { WAYS } from '../employees/check-in-text';
import { ExtraSection } from '../extra/ExtraSection';
import { EXTRA_FROM } from '../extra/extra-text';
import { ExtraWindow, type ExtraAsk } from '../extra/ExtraWindow';
import { TakeDayBackDialog } from '../leave/ChangeLeaveDialogs';
import { OWN_LEAVE, withPart } from '../leave/leave-text';
import { KeepLockedDialog } from '../months/MonthDialogs';
import { RecordLeaveDialog } from '../leave/RecordLeaveDialog';
import { companyToday } from '../payroll/payroll-format';
import { Banner, Button, DetailList, DetailRow, Note, TextLink } from '../ui/basics';
import { DayLine } from '../ui/charts';
import { Confirm, Drawer } from '../ui/dialogs';
import { Loaded } from '../ui/page';
import { minutesInto, stampText, timeOn } from './clock';
import { CorrectDialog } from './CorrectDialog';
import { FlagBadges, ResultBadges } from './DayBadges';
import { canKeepDay, canKeepLeave, endOf, handText, isGoingOn, isWithoutResult, leaveName, lengthText, punchName, REASON, reasonsOf, shiftText } from './day-text';
import { DecideDialog } from './DecideDialog';
import { KeepDayDialog } from './KeepDayDialog';
import { NotUpToDate } from './NotUpToDate';
import { PunchItem } from './PunchItem';

type Verdict = 'ACCEPTED' | 'REJECTED';
type Told = NonNullable<Corrected['times'] | Corrected['result']>;
/** The window over the panel. */
type Asking =
  | { what: 'TIMES' | 'RESULT' | 'KEEP' | 'KEEP_LEAVE' | 'KEEP_LOCKED' | 'RECORD_LEAVE' }
  | { what: 'TAKE_LEAVE_BACK'; requestId: string }
  | { what: 'DECIDE'; punch: Punch; verdict: Verdict }
  | { what: 'REQUEST'; line: Approval; yes: boolean }
  | { what: 'UNDO'; correction: Told; text: string }
  | { what: 'EXTRA'; ask: ExtraAsk };

/** One day of one person: what the phone sent and what HR changed, side by side. It opens from the day and from the month. */
export function DayDrawer({ employeeId, date, onClose }: { employeeId: string; date: string; onClose: () => void }) {
  const query = usePersonDay({ employeeId, date });
  const [asking, setAsking] = useState<Asking | null>(null);
  const person = query.data;
  // A result and times are for a day that has come and on which attendance has started.
  const mayCorrect = person?.canChange && !isWithoutResult(person.day);
  const isLeaveAllDay = Boolean(person?.day.leave?.first && person.day.leave.second);
  return (
    <Drawer
      wide
      title={person?.name ?? 'One day'}
      subtitle={`${formatDay(date)}${person?.designation ? `. ${person.designation}` : ''}`}
      onClose={onClose}
      footer={(
        <>
          <Button look="secondary" onClick={onClose}>Close</Button>
          {mayCorrect && (
            <>
              {!isLeaveAllDay && <Button look="secondary" onClick={() => setAsking({ what: 'RESULT' })}>Change result</Button>}
              <Button icon="edit" onClick={() => setAsking({ what: 'TIMES' })}>Enter by hand</Button>
            </>
          )}
        </>
      )}
    >
      <Loaded query={query}>
        {(data) => (
          <>
            <NotUpToDate query={query} />
            <Panel person={data} onAsk={setAsking} />
            {asking && <Window asking={asking} person={data} onClose={() => setAsking(null)} />}
          </>
        )}
      </Loaded>
    </Drawer>
  );
}

function Window({ asking, person: { employeeId, name, employeeCode, day, seen }, onClose }: { asking: Asking; person: PersonDay; onClose: () => void }) {
  const about = `${name}, ${formatDay(day.date)}`;
  if (asking.what === 'DECIDE') {
    const { punch, verdict } = asking;
    return <DecideDialog punch={punch} verdict={verdict} about={`${about}, ${punch.kind === 'IN' ? 'in' : 'out'} ${timeOn(day.date, punch.time)}`} onClose={onClose} />;
  }
  if (asking.what === 'REQUEST') return <AnswerDialog kind="CORRECTION" yes={asking.yes} lines={[asking.line]} onClose={onClose} />;
  if (asking.what === 'EXTRA') return <ExtraWindow ask={asking.ask} onClose={onClose} />;
  if (asking.what === 'KEEP' || asking.what === 'KEEP_LEAVE') return <KeepDayDialog day={{ employeeId, date: day.date }} seen={seen} about={about} isLeave={asking.what === 'KEEP_LEAVE'} onClose={onClose} />;
  if (asking.what === 'TAKE_LEAVE_BACK') return <TakeDayBackDialog requestId={asking.requestId} date={day.date} about={about} onClose={onClose} />;
  if (asking.what === 'KEEP_LOCKED') return <KeepLockedDialog day={{ employeeId, date: day.date }} about={about} onClose={onClose} />;
  if (asking.what === 'RECORD_LEAVE') return <RecordLeaveDialog people={[{ id: employeeId, name, employeeCode }]} day={day.date} part={missedPart(day)} onClose={onClose} />;
  if (asking.what === 'UNDO') return <UndoDialog correction={asking.correction} text={asking.text} about={about} onClose={onClose} />;
  return <CorrectDialog title={asking.what === 'TIMES' ? 'Enter attendance by hand' : 'Change the result'} about={about} days={[{ employeeId, date: day.date }]} kind={asking.what} leave={day.leave} onClose={onClose} />;
}

/** The half that somebody missed when they were there in the other one. */
function missedPart({ first, second }: Day) {
  if ((first === 'ABSENT') === (second === 'ABSENT')) return 'WHOLE';
  return first === 'ABSENT' ? 'FIRST' : 'SECOND';
}

function Panel({ person, onAsk }: { person: PersonDay; onAsk: (asking: Asking) => void }) {
  const { employeeId, name, day, waiting, canChange, request } = person;
  const decide = useDecidePunches();
  const confirm = useConfirmEnds();
  const keep = useKeepCorrection();
  const [problem, setProblem] = useState('');
  const busy = decide.isPending || confirm.isPending || keep.isPending;
  const reasons = reasonsOf(day);
  const flagged = waiting || day.closedAt !== null || day.corrected !== null;

  /** An answer with a line for the day can still say that it was not done. */
  async function run(action: Promise<Results | { ok: true }>, done: string) {
    setProblem('');
    try {
      const answer = await action;
      const refused = 'results' in answer && answer.results.find((line) => !line.ok);
      if (refused) setProblem(refused.problem ?? 'That was not possible. Try again.');
      else showActionSuccess({ message: done });
    } catch (err: unknown) {
      setProblem(getApiErrorMessage(err, 'That was not saved. Try again.'));
    }
  }
  function onDecide(punch: Punch, verdict: Verdict) {
    // The others may have been refused at first, and then the server asks for a reason.
    if (verdict === 'ACCEPTED' && (punch.state === 'TO_CHECK' || punch.state === 'COUNTED')) void run(decide.mutateAsync({ ids: [punch.id], verdict, undecided: !punch.decision }), `The ${punchName(punch)} is accepted`);
    else onAsk({ what: 'DECIDE', punch, verdict });
  }
  const kept = toKeep(day.corrected);
  const isOldResult = day.corrected?.lookAgain === 'TIMES_AFTER_RESULT';
  const leaveFrom = useLeaveFrom();
  // Whoever is in HR plans the own leave there, and not on the day.
  const isOwnToCome = !canChange && Boolean(day.leave) && day.date > companyToday();
  // A day off and a holiday take no leave.
  const mayMarkLeave = canChange && leaveFrom !== null && day.date >= leaveFrom && !day.leave && (day.kind === 'SHIFT' || day.kind === 'NO_SHIFT') && !day.holiday;

  return (
    <>
      <div className="flex flex-wrap items-start gap-2"><ResultBadges day={day} />{flagged && <FlagBadges row={person} />}</div>
      {problem && <Banner tone="danger" title={problem} />}
      {reasons.length > 0 && <Banner tone="warning" title="HR has to look at this day" message={reasons.map((reason) => <span key={reason} className="block">{REASON[reason]}</span>)} />}
      {canChange && day.corrected?.lookAgain && kept && (
        <div className="flex flex-wrap items-center gap-3">
          <Button size="small" busy={keep.isPending && 'Saving'} disabled={busy} onClick={() => void run(keep.mutateAsync({ id: kept.id, seen: person.seen }), 'The correction stays')}>Keep the {isOldResult ? 'result' : 'correction'}</Button>
          <p className="hr-foot min-w-0 flex-1 text-hr-muted">Or change the day again, or undo the {isOldResult ? 'result' : 'correction'}.</p>
        </div>
      )}
      {canChange && canKeepDay(day) && !request && <Button size="small" className="self-start" disabled={busy} onClick={() => onAsk({ what: 'KEEP' })}>Keep the day</Button>}
      {day.leave && (
        <OnLeave day={day}>
          {canChange && leaveFrom !== null && leavesOf(day).map(({ requestId, part }) => (
            <Button key={requestId} look={reasons.includes('CAME_ON_LEAVE') ? 'primary' : 'secondary'} size="small" disabled={busy} onClick={() => onAsk({ what: 'TAKE_LEAVE_BACK', requestId })}>{withPart('Take the leave back', part)}</Button>
          ))}
          {canChange && canKeepLeave(day) && <Button look="secondary" size="small" disabled={busy} onClick={() => onAsk({ what: 'KEEP_LEAVE' })}>Keep the leave</Button>}
        </OnLeave>
      )}
      {mayMarkLeave && <Button look="secondary" size="small" className="self-start" disabled={busy} onClick={() => onAsk({ what: 'RECORD_LEAVE' })}>Mark leave</Button>}
      {request && <AskedFor request={request} date={day.date} onAnswer={canChange ? (yes) => onAsk({ what: 'REQUEST', line: asLine(person, request), yes }) : undefined} />}
      <TimeLine day={day} />
      {(day.closedAt || reasons.includes('END')) && (
        <End
          person={person}
          busy={busy}
          onConfirm={(time) => void run(confirm.mutateAsync({ days: [{ employeeId, date: day.date, time }] }), 'Time confirmed')}
          onTake={(checkOut) => onDecide(checkOut, 'ACCEPTED')}
          onEnter={() => onAsk({ what: 'TIMES' })}
        />
      )}
      {person.extra && <ExtraSection person={person} extra={day.locked ? { ...person.extra, canDecide: false } : person.extra} onAsk={(ask) => onAsk({ what: 'EXTRA', ask })} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <Side title="From the phone">
          {day.punches.length === 0 ? <p className="hr-sub text-hr-muted">Nothing came from the phone for this day.</p> : (
            <ul>
              {day.punches.map((punch) => (
                <PunchItem key={punch.id} punch={punch} date={day.date} name={name} mayOpenPhotos={person.mayOpenPhotos} busy={busy} onDecide={canChange ? (verdict) => onDecide(punch, verdict) : undefined} />
              ))}
            </ul>
          )}
        </Side>
        <Side title="Changed by HR">
          <Corrections day={day} onUndo={canChange ? (correction, text) => onAsk({ what: 'UNDO', correction, text }) : undefined} />
        </Side>
      </div>
      {day.locked?.changed && (
        <Banner
          tone="warning"
          title="Something came after this day was closed"
          message={<>It changes nothing by itself. Under <TextLink to={`/hr/month-close?month=${day.locked.month}`}>Month close</TextLink> you open the month again, or change the paid day where it is paid. Or keep the day as it was closed.</>}
          action={!person.isOwn && <Button look="secondary" size="small" onClick={() => onAsk({ what: 'KEEP_LOCKED' })}>Keep the day</Button>}
        />
      )}
      {!canChange && <Note icon="lock">{day.locked ? `${formatMonth(day.locked.month)} is closed. This is the day as it was then.` : isOwnToCome ? OWN_LEAVE : whyFixed(day.date)}</Note>}
      {isOwnToCome && leaveFrom !== null && leavesOf(day).map(({ requestId, part }) => <TextLink key={requestId} to={`/hr/leave/requests?open=${requestId}`} className="self-start">{withPart('Open the leave', part)}</TextLink>)}
      <Facts day={day} hasExtra={Boolean(person.extra && (person.extra.exempt || day.date >= EXTRA_FROM))} />
      <TextLink to={`/hr/employees/${employeeId}?tab=history`} className="self-start">Change history</TextLink>
    </>
  );
}

const whyFixed = (date: string) =>
  date < `${addMonths(companyToday().slice(0, 7), -1)}-01`
    ? 'This day is too old to change. Days can be changed back to the first day of last month.'
    : 'You cannot change this day. Only the Owner changes something on their own record.';

/** "Keep it" is about the correction that was made last, or about the result when the times came after it. */
function toKeep(corrected: Corrected | null): Told | null {
  if (corrected?.lookAgain === 'TIMES_AFTER_RESULT') return corrected.result;
  if (!corrected?.times || !corrected.result) return corrected?.times ?? corrected?.result ?? null;
  return corrected.times.at > corrected.result.at ? corrected.times : corrected.result;
}

function Side({ title, children }: { title: string; children: ReactNode }) {
  return <section aria-label={title} className="min-w-0"><h3 className="hr-headline">{title}</h3><div className="mt-2">{children}</div></section>;
}

/** The request of this day as a line of the page "Approvals". */
const asLine = ({ day, waiting: _waiting, forgottenThisMonth: _forgotten, canChange: _canChange, mayOpenPhotos: _photos, seen: _seen, extra: _extra, ...person }: PersonDay, request: AskedCorrection): Approval => ({
  ...person, id: request.id, kind: 'CORRECTION', date: day.date, since: request.askedAt, onlyOwner: false, alone: null, forgotten: 0, day, punchId: null, request, leave: null, permission: null, waitingFor: null, phone: null,
});

/** Each leave of the day once. The two halves can belong to different ones, and only then the part matters. */
function leavesOf({ leave }: Day) {
  const { first, second } = leave ?? {};
  if (first && second && first.requestId !== second.requestId) return [{ requestId: first.requestId, part: 'FIRST' as const }, { requestId: second.requestId, part: 'SECOND' as const }];
  const one = first ?? second;
  return one ? [{ requestId: one.requestId, part: 'WHOLE' as const }] : [];
}

function OnLeave({ day: { leave }, children }: { day: Day; children: ReactNode }) {
  const { first, second } = leave!;
  const isSame = first && second && first.requestId === second.requestId && first.paid === second.paid;
  const lines: [DayLeave | null, 'WHOLE' | 'FIRST' | 'SECOND'][] = isSame ? [[first, 'WHOLE']] : [[first, 'FIRST'], [second, 'SECOND']];
  return (
    <section aria-label="Leave" className="flex flex-col gap-3 rounded-hr-control border border-hr-line px-4 py-3">
      {lines.map(([one, part]) => one && <p key={part} className="hr-body-medium">{withPart(leaveName(one), part)}</p>)}
      <div className="flex flex-wrap gap-2 empty:hidden">{children}</div>
    </section>
  );
}

function AskedFor({ request, date, onAnswer }: { request: AskedCorrection; date: string; onAnswer?: (yes: boolean) => void }) {
  return (
    <section aria-label="Asked for a correction" className="flex flex-col gap-3 rounded-hr-control border border-hr-line px-4 py-3">
      <p className="hr-body-medium">Asks for a correction: {askedText(date, request)}</p>
      <p className="hr-sub">Recorded when they asked: {recordedText(date, request.recorded)}</p>
      <p className="hr-foot wrap-anywhere">“{request.reason}”</p>
      <p className="hr-foot text-hr-muted">Sent {stampText(request.askedAt)}</p>
      {onAnswer && (
        <div className="flex flex-wrap gap-2">
          <Button size="small" aria-label="Approve the request" onClick={() => onAnswer(true)}>Approve</Button>
          <Button look="secondary" size="small" aria-label="Reject the request" onClick={() => onAnswer(false)}>Reject</Button>
        </div>
      )}
    </section>
  );
}

/** The shift with the first check-in, and the end, or now while the day is going on. */
function TimeLine({ day }: { day: Day }) {
  const { date, shift, checkIn } = day;
  const end = endOf(day);
  if (!shift || !checkIn || (!end && !isGoingOn(day))) return null;
  const point = (instant: string) => ({ at: minutesInto(date, instant), text: timeOn(date, instant) });
  const [starts, ends] = [shift.starts, shift.ends].map((text) => ({ at: Number(text.slice(0, 2)) * 60 + Number(text.slice(3)), text }));
  return (
    <DayLine
      start={starts}
      end={ends.at > starts.at ? ends : { ...ends, at: ends.at + 24 * 60 }}
      from={point(checkIn)}
      to={point(end ?? new Date().toISOString())}
      toLabel={end ? 'Out' : 'Now'}
    />
  );
}

type EndProps = { person: PersonDay; busy: boolean; onConfirm: (time: string) => void; onTake: (checkOut: Punch) => void; onEnter: () => void };

/** The end of the work: closed automatically, or between two times. */
function End({ person: { day, request, forgottenThisMonth, canChange }, busy, onConfirm, onTake, onEnter }: EndProps) {
  const { date, closedAt, checkOut, endOpen } = day;
  const automatic = closedAt && timeOn(date, closedAt);
  const sent = checkOut ? day.punches.find((punch) => punch.kind === 'OUT' && punch.time === checkOut) : undefined;
  const refused = day.punches.filter(({ kind, state }) => kind === 'OUT' && state === 'REFUSED');
  return (
    <section aria-label="End of the work" className="flex flex-col gap-3 rounded-hr-control border border-hr-line px-4 py-3">
      {automatic && <p className="hr-body-medium">Closed automatically at {automatic}, {day.leave?.second ? 'when the leave starts' : 'the end of the shift'}.{endOpen ? '' : ' HR confirmed this time.'}</p>}
      {sent && <p className="hr-sub">The phone sent a check-out at {timeOn(date, sent.time)}.</p>}
      {refused.map(({ id, time, marks }) => <p key={id} className="hr-sub">A check-out at {timeOn(date, time)} {marks.includes('FACE_DIFFERENT') ? 'does not count: the face in its photo does not match.' : 'was refused at the phone.'}</p>)}
      {closedAt && <p className="hr-foot text-hr-muted">Check-outs forgotten in {formatMonth(date.slice(0, 7))}: {forgottenThisMonth}</p>}
      {canChange && endOpen && request && <p className="hr-foot">Decide the request first.</p>}
      {canChange && endOpen && !request && (
        <div className="flex flex-wrap gap-2">
          {closedAt && <Button size="small" disabled={busy} onClick={() => onConfirm(closedAt)}>Confirm {automatic}</Button>}
          {sent && <Button look={closedAt ? 'secondary' : 'primary'} size="small" disabled={busy} onClick={() => onTake(sent)}>Take the check-out, {timeOn(date, sent.time)}</Button>}
          {refused.map((punch) => <Button key={punch.id} look="secondary" size="small" disabled={busy} onClick={() => onTake(punch)}>Accept the check-out, {timeOn(date, punch.time)}</Button>)}
          <Button look="secondary" size="small" disabled={busy} onClick={onEnter}>Enter the real time</Button>
        </div>
      )}
    </section>
  );
}

function Corrections({ day: { date, corrected, kept }, onUndo }: { day: Day; onUndo?: (correction: Told, text: string) => void }) {
  if (!corrected?.times && !corrected?.result && !kept) return <p className="hr-sub text-hr-muted">Nothing.</p>;
  const { times, result } = corrected ?? {};
  const typed = times && [times.checkIn && `Check-in set to ${timeOn(date, times.checkIn)}`, times.checkOut && `Check-out set to ${timeOn(date, times.checkOut)}`].filter(Boolean).join('. ');
  return (
    <ul>
      {times && typed && <CorrectionItem date={date} correction={times} text={typed} onUndo={onUndo} />}
      {result && <CorrectionItem date={date} correction={result} text={`Result set to: ${handText(result)}`} onUndo={onUndo} />}
      {kept && (
        <li className="flex flex-col items-start gap-2 border-t border-hr-pressed py-3 first:border-t-0">
          <p className="hr-body-medium">Kept as it is</p>
          <p className="hr-foot wrap-anywhere">“{kept.reason}”</p>
          <p className="hr-foot text-hr-muted">{whoAndWhen(kept, 'A former user')}</p>
        </li>
      )}
    </ul>
  );
}

const whoAndWhen = ({ by, at }: { by: string | null; at: string }, former = 'a former user') => `${by ?? former}, ${stampText(at)}`;

function CorrectionItem({ date, correction, text, onUndo }: { date: string; correction: Told; text: string; onUndo?: (correction: Told, text: string) => void }) {
  // Then the reason is what the person wrote, not HR.
  const request = 'request' in correction ? correction.request : null;
  return (
    <li className="flex flex-col items-start gap-2 border-t border-hr-pressed py-3 first:border-t-0">
      <p className="hr-body-medium">{text}</p>
      <p className="hr-foot wrap-anywhere">{request && `Asked for by the person: ${askedText(date, request)}. `}“{correction.reason}”</p>
      <p className="hr-foot text-hr-muted">{request ? `Approved by ${whoAndWhen(request)}` : whoAndWhen(correction, 'A former user')}</p>
      {request?.comment && <p className="hr-foot wrap-anywhere">Answer: “{request.comment}”</p>}
      {request?.kept && <p className="hr-foot text-hr-muted">Kept by {whoAndWhen(correction)}</p>}
      {onUndo && <Button look="secondary" size="small" aria-label={`Undo: ${text}`} onClick={() => onUndo(correction, text)}>Undo</Button>}
    </li>
  );
}

function UndoDialog({ correction, text, about, onClose }: { correction: Told; text: string; about: string; onClose: () => void }) {
  const undo = useUndoCorrection();
  const [problem, setProblem] = useState('');
  async function submit() {
    setProblem('');
    try {
      await undo.mutateAsync(correction.id);
      showActionSuccess({ message: 'Correction undone' });
      onClose();
    } catch (err: unknown) {
      setProblem(getApiErrorMessage(err, 'That was not saved. Try again.'));
    }
  }
  return (
    <Confirm title="Undo this correction?" subtitle={about} confirmLabel="Undo it" busyLabel="Undoing" cancelLabel="Go back" danger busy={undo.isPending} onClose={onClose} onConfirm={() => void submit()}>
      <p className="hr-body">{text}. Without it the day is worked out again. If there is an older correction of the same kind, that one counts again.</p>
      {problem && <Banner tone="danger" title={problem} />}
    </Confirm>
  );
}

/** While somebody is at work the server has counted only what lies before the last check-out. */
function workedText(day: Day): string {
  if (!isGoingOn(day)) return lengthText(day.workedMinutes);
  return day.workedMinutes > 0 ? `${lengthText(day.workedMinutes)} up to the last check-out` : 'Counted after the check-out';
}

/** `hasExtra`: the part of the panel about extra time says everything about it. */
function Facts({ day, hasExtra }: { day: Day; hasExtra: boolean }) {
  const { shift, shop, way, workFrom, workTo } = day;
  const minutes: [string, number][] = [['Permission used', day.permissionMinutes ?? 0], ['Permission without pay', day.unpaidMinutes ?? 0], ['Late', day.lateMinutes], ['Left early', day.earlyMinutes], ['Extra time', hasExtra ? 0 : day.extraMinutes]];
  return (
    <DetailList>
      <DetailRow label="Shift">{shiftText(day)}</DetailRow>
      {shift && day.holiday && <DetailRow label="Holiday">{day.holiday}</DetailRow>}
      {shift?.restFrom && <DetailRow label="Rest">{shift.restFrom} to {shift.restTo}</DetailRow>}
      {day.leave && workFrom && workTo && <DetailRow label="Work without the leave">{timeOn(day.date, workFrom)} to {timeOn(day.date, workTo)}</DetailRow>}
      {day.permissions && (
        <DetailRow label="Permission">
          <span className="flex flex-col items-end">{day.permissions.map(({ requestId, from, to }) => <TextLink key={requestId} to={`/hr/leave/permission?month=${day.date.slice(0, 7)}&open=${requestId}`}>{from} to {to}</TextLink>)}</span>
        </DetailRow>
      )}
      <DetailRow label="Shop">{shop?.name ?? 'None'}</DetailRow>
      {way !== 'PHONE' && <DetailRow label="Way of checking in">{WAYS[way].title}</DetailRow>}
      <DetailRow label="Worked">{workedText(day)}</DetailRow>
      {minutes.filter(([, value]) => value > 0).map(([label, value]) => <DetailRow key={label} label={label}>{lengthText(value)}</DetailRow>)}
    </DetailList>
  );
}
