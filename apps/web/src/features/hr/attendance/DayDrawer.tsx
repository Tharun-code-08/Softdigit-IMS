import { useState, type ReactNode } from 'react';
import type { Approval } from '@/hooks/use-hr-approvals';
import { useLeaveAvailable } from '@/hooks/use-leave';
import { useLeaveRequest, type LeavePart } from '@/hooks/use-leave-requests';
import {
  useConfirmEnds, useDecidePunches, useKeepCorrection, usePersonDay, useUndoCorrection, type AskedCorrection, type Corrected, type Day, type DayLeave, type PersonDay, type Punch, type Results,
} from '@/hooks/use-attendance';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { AnswerDialog } from '../approvals/AnswerDialog';
import { askedText, recordedText } from '../approvals/approval-text';
import { addMonths, formatDay, formatMonth } from '../data/dates';
import { WAYS } from '../employees/check-in-text';
import { TakeOutDialog } from '../leave/ChangeLeaveDialogs';
import { leaveName, withHalf } from '../leave/leave-text';
import { RecordLeaveDialog } from '../leave/RecordLeaveDialog';
import { companyToday } from '../payroll/payroll-format';
import { Banner, Button, DetailList, DetailRow, Note, TextLink } from '../ui/basics';
import { DayLine } from '../ui/charts';
import { Confirm, Drawer, Modal } from '../ui/dialogs';
import { Loaded } from '../ui/page';
import { minutesInto, stampText, timeOn } from './clock';
import { CorrectDialog } from './CorrectDialog';
import { FlagBadges, ResultBadges } from './DayBadges';
import { endOf, handText, isGoingOn, keepOf, lengthText, punchName, REASON, reasonsOf, shiftText } from './day-text';
import { DecideDialog } from './DecideDialog';
import { KeepDayDialog } from './KeepDayDialog';
import { NotUpToDate } from './NotUpToDate';
import { PunchItem } from './PunchItem';

type Verdict = 'ACCEPTED' | 'REJECTED';
type Told = NonNullable<Corrected['times'] | Corrected['result']>;
/** The window over the panel. */
type Asking =
  | { what: 'TIMES' | 'RESULT' | 'MARK_LEAVE' }
  | { what: 'KEEP'; kept: 'LEAVE' | 'HOLIDAY' }
  | { what: 'TAKE_BACK'; requestId: string }
  | { what: 'DECIDE'; punch: Punch; verdict: Verdict }
  | { what: 'REQUEST'; line: Approval; yes: boolean }
  | { what: 'UNDO'; correction: Told; text: string };

/** One day of one person: what the phone sent and what HR changed, side by side. It opens from the day and from the month. */
export function DayDrawer({ employeeId, date, onClose }: { employeeId: string; date: string; onClose: () => void }) {
  const query = usePersonDay({ employeeId, date });
  const [asking, setAsking] = useState<Asking | null>(null);
  const person = query.data;
  // A result and times are for a day on which attendance has started.
  const mayCorrect = person?.canChange && person.day.state !== 'NO_ATTENDANCE';
  const { available, from } = useLeaveAvailable(true).data ?? {};
  const { leave = null, kind } = person?.day ?? {};
  const mayMarkLeave = person?.canChange && available && !!from && date >= from && !leave && (kind === 'SHIFT' || kind === 'NO_SHIFT');
  return (
    <Drawer
      wide
      title={person?.name ?? 'One day'}
      subtitle={`${formatDay(date)}${person?.designation ? `. ${person.designation}` : ''}`}
      onClose={onClose}
      footer={(
        <>
          <Button look="secondary" onClick={onClose}>Close</Button>
          {mayMarkLeave && <Button look="secondary" icon="sun" onClick={() => setAsking({ what: 'MARK_LEAVE' })}>Mark leave</Button>}
          {mayCorrect && (
            <>
              {!(leave?.first && leave.second) && <Button look="secondary" onClick={() => setAsking({ what: 'RESULT' })}>Change result</Button>}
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

function Window({ asking, person: { employeeId, employeeCode, name, day, seen }, onClose }: { asking: Asking; person: PersonDay; onClose: () => void }) {
  const about = `${name}, ${formatDay(day.date)}`;
  if (asking.what === 'DECIDE') {
    const { punch, verdict } = asking;
    return <DecideDialog punch={punch} verdict={verdict} about={`${about}, ${punch.kind === 'IN' ? 'in' : 'out'} ${timeOn(day.date, punch.time)}`} onClose={onClose} />;
  }
  if (asking.what === 'REQUEST') return <AnswerDialog kind="CORRECTION" yes={asking.yes} lines={[asking.line]} onClose={onClose} />;
  if (asking.what === 'MARK_LEAVE') return <RecordLeaveDialog start={{ people: [{ id: employeeId, name, employeeCode }], from: day.date, part: missedPart(day) }} onClose={onClose} />;
  if (asking.what === 'TAKE_BACK') return <TakeBackDialog requestId={asking.requestId} date={day.date} onClose={onClose} />;
  if (asking.what === 'KEEP') return <KeepDayDialog what={asking.kept} day={{ employeeId, date: day.date }} seen={seen} about={about} onClose={onClose} />;
  if (asking.what === 'UNDO') return <UndoDialog correction={asking.correction} text={asking.text} about={about} onClose={onClose} />;
  return <CorrectDialog title={asking.what === 'TIMES' ? 'Enter attendance by hand' : 'Change the result'} about={about} days={[{ employeeId, date: day.date }]} kind={asking.what} leave={day.leave} onClose={onClose} />;
}

/** The one half that they missed, when they were there for the other one. */
const missedPart = ({ first, second }: Day): LeavePart => (first !== second && first === 'ABSENT' ? 'FIRST' : first !== second && second === 'ABSENT' ? 'SECOND' : 'WHOLE');

/** Takes this day out of its leave, which is read first: it can be another one by now. */
function TakeBackDialog({ requestId, date, onClose }: { requestId: string; date: string; onClose: () => void }) {
  const leave = useLeaveRequest(requestId);
  if (leave.data) return <TakeOutDialog leave={leave.data} day={date} read={leave.refetch} onClose={onClose} />;
  return <Modal title="Take the leave back?" onClose={onClose} footer={<Button look="secondary" onClick={onClose}>Close</Button>}><Loaded query={leave}>{() => null}</Loaded></Modal>;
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
  const keepWhat = keepOf(day);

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
      {day.leave && <Leave day={day} onTakeBack={canChange ? (requestId) => onAsk({ what: 'TAKE_BACK', requestId }) : undefined} onKeep={canChange && keepWhat === 'LEAVE' && !request ? () => onAsk({ what: 'KEEP', kept: 'LEAVE' }) : undefined} />}
      {canChange && keepWhat === 'HOLIDAY' && !request && <Button size="small" className="self-start" disabled={busy} onClick={() => onAsk({ what: 'KEEP', kept: 'HOLIDAY' })}>Keep the day</Button>}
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
      {!canChange && <Note icon="lock">{whyFixed(day.date)}</Note>}
      <Facts day={day} />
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

/** The leave of the day: one for the whole day, or one for each half. */
function Leave({ day: { leave, cameOnLeave }, onTakeBack, onKeep }: { day: Day; onTakeBack?: (requestId: string) => void; onKeep?: () => void }) {
  const { first, second } = leave!;
  const isOne = first && second && first.requestId === second.requestId && first.paid === second.paid;
  const parts = (isOne ? [[first, 'WHOLE']] : [[first, 'FIRST'], [second, 'SECOND']]) as [DayLeave | null, LeavePart][];
  // Two halves of one leave, of which one is paid, go back together.
  const requests = [...new Set([first, second].flatMap((half) => half?.requestId ?? []))];
  return (
    <section aria-label="Leave" className="flex flex-col gap-3 rounded-hr-control border border-hr-line px-4 py-3">
      {parts.map(([half, part]) => half && <p key={part} className="hr-body-medium break-words">{withHalf(leaveName(half), part)}</p>)}
      <div className="flex flex-wrap items-center gap-3">
        {onTakeBack && requests.map((id, index) => (
          <Button key={id} look={cameOnLeave && index === 0 ? 'primary' : 'secondary'} size="small" onClick={() => onTakeBack(id)}>{requests.length === 1 ? 'Take the leave back' : `Take back the ${index === 0 ? 'first' : 'second'} half`}</Button>
        ))}
        {onKeep && <Button look="secondary" size="small" onClick={onKeep}>Keep the leave</Button>}
        {requests.map((id, index) => <TextLink key={id} to={`/hr/leave/requests?open=${encodeURIComponent(id)}`}>{requests.length === 1 ? 'Open the leave' : `Open the leave of the ${index === 0 ? 'first' : 'second'} half`}</TextLink>)}
      </div>
    </section>
  );
}

function Side({ title, children }: { title: string; children: ReactNode }) {
  return <section aria-label={title} className="min-w-0"><h3 className="hr-headline">{title}</h3><div className="mt-2">{children}</div></section>;
}

/** The request of this day as a line of the page "Approvals". */
const asLine = ({ day, waiting: _waiting, forgottenThisMonth: _forgotten, canChange: _canChange, mayOpenPhotos: _photos, seen: _seen, ...person }: PersonDay, request: AskedCorrection): Approval => ({
  ...person, id: request.id, kind: 'CORRECTION', date: day.date, since: request.askedAt, onlyOwner: false, alone: null, forgotten: 0, day, punchId: null, request, phone: null,
});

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
      {automatic && <p className="hr-body-medium">Closed automatically at {automatic}, the end of the shift.{endOpen ? '' : ' HR confirmed this time.'}</p>}
      {sent && <p className="hr-sub">The phone sent a check-out at {timeOn(date, sent.time)}.</p>}
      {refused.map(({ id, time }) => <p key={id} className="hr-sub">A check-out at {timeOn(date, time)} was refused at the phone.</p>)}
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

function Facts({ day }: { day: Day }) {
  const { shift, shop, way } = day;
  const minutes: [string, number][] = [['Late', day.lateMinutes], ['Left early', day.earlyMinutes], ['Extra time', day.extraMinutes]];
  return (
    <DetailList>
      <DetailRow label="Shift">{shiftText(day)}</DetailRow>
      {shift && day.holiday && <DetailRow label="Holiday">{day.holiday}</DetailRow>}
      {shift?.restFrom && <DetailRow label="Rest">{shift.restFrom} to {shift.restTo}</DetailRow>}
      <DetailRow label="Shop">{shop?.name ?? 'None'}</DetailRow>
      {way !== 'PHONE' && <DetailRow label="Way of checking in">{WAYS[way].title}</DetailRow>}
      <DetailRow label="Worked">{workedText(day)}</DetailRow>
      {minutes.filter(([, value]) => value > 0).map(([label, value]) => <DetailRow key={label} label={label}>{lengthText(value)}</DetailRow>)}
    </DetailList>
  );
}
