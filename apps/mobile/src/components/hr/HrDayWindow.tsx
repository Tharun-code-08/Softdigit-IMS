import { router } from 'expo-router';
import { HrActionSheet } from '@/components/hr/HrActionSheet';
import { HrAnswerSheet } from '@/components/hr/HrAnswerSheet';
import { HrCorrectSheet } from '@/components/hr/HrCorrectSheet';
import { HrExtraSheet } from '@/components/hr/HrExtraSheets';
import { HrRecordLeaveSheet } from '@/components/hr/HrRecordLeaveSheet';
import { answersBy, type HrSender } from '@/hooks/use-hr-answers';
import { readLeaveVersion } from '@/hooks/use-hr-day';
import { decideRequest, outcomeOf, type Answered, type HrRequest } from '@/lib/hr/answer-request';
import { lineOfRequest } from '@/lib/hr/approval-line';
import type { PersonDay, Punch } from '@/lib/hr/attendance-types';
import { timeOn } from '@/lib/hr/clock';
import { formatDay } from '@/lib/hr/dates';
import { KEEP, missedPart, type DayAsk } from '@/lib/hr/day-panel';
import { keepClosedDayRequest, keepDayRequest, takeLeaveBackRequest, undoRequest } from '@/lib/hr/day-requests';
import { punchName } from '@/lib/hr/day-text';
import { leavePage } from '@/lib/hr/hr-pages';
import { REASON_HELP } from '@/lib/hr/leave-text';

const IN_HISTORY = 'Required. It stands in the change history.';

type Props = {
  ask: DayAsk;
  /** The day as it was when the window was opened: what somebody else changes meanwhile has to be looked at first. */
  person: PersonDay;
  sendAs: string;
  sender: HrSender;
  onClose: () => void;
};

/** The window over the page of a day, for what was pressed there. */
export function HrDayWindow({ ask, person, sendAs, sender, onClose }: Props) {
  const { employeeId, name, day, seen } = person;
  const ref = { employeeId, date: day.date };
  const about = `${name}, ${formatDay(day.date)}`;
  const sending = { sendAs, sender, onClose };
  const shared = { about, busy: sender.isBusy(sendAs), onClose };
  const send = async (request: HrRequest): Promise<Answered | null> => {
    const sent = await sender.send<unknown>([sendAs], request);
    return sent && outcomeOf(request, sent.data);
  };

  switch (ask.what) {
    case 'TIMES':
    case 'RESULT':
      return <HrCorrectSheet kind={ask.what} about={about} day={ref} known={day} {...sending} />;
    case 'REQUEST':
      return <HrAnswerSheet line={lineOfRequest(person, ask.request)} yes={ask.yes} answers={answersBy(sender)} onClose={onClose} />;
    case 'EXTRA':
      return <HrExtraSheet ask={ask.ask} {...sending} />;
    case 'RECORD_LEAVE':
      return <HrRecordLeaveSheet person={person} day={day.date} part={missedPart(day)} onOpenLeave={(id) => { onClose(); router.push(leavePage(id)); }} {...sending} />;
    case 'DECIDE':
      return <DecideSheet punch={ask.punch} yes={ask.yes} about={`${about}, ${ask.punch.kind === 'IN' ? 'in' : 'out'} ${timeOn(day.date, ask.punch.time)}`} busy={shared.busy} send={send} onClose={onClose} />;
    case 'KEEP':
    case 'KEEP_LEAVE': {
      const { follows, ...words } = ask.what === 'KEEP' ? KEEP.HOLIDAY : KEEP.LEAVE;
      return <HrActionSheet {...words} {...shared} follows={[follows]} reasonHint={IN_HISTORY} save={(reason) => send(keepDayRequest(ref, seen, reason))} />;
    }
    case 'KEEP_LOCKED': {
      const { follows, ...words } = KEEP.CLOSED;
      return <HrActionSheet {...words} {...shared} follows={[follows]} reasonHint={IN_HISTORY} save={(reason) => send(keepClosedDayRequest(ref, reason))} />;
    }
    case 'TAKE_LEAVE_BACK':
      return (
        <HrActionSheet
          {...shared}
          title="Take the leave back?"
          label="Take it back"
          danger
          done="Leave taken back"
          follows={['It is not leave any more, and the day counts by the check-ins. If it was paid, it goes back to the balance. Other days of the same leave stay.']}
          reasonHint={REASON_HELP}
          save={async (reason) => send(takeLeaveBackRequest(ask.requestId, { version: await readLeaveVersion(ask.requestId), date: day.date, reason }))}
        />
      );
    case 'UNDO':
      return (
        <HrActionSheet
          {...shared}
          title="Undo this correction?"
          label="Undo it"
          danger
          done="Correction undone"
          follows={[`${ask.text}. Without it the day is worked out again. If there is an older correction of the same kind, that one counts again.`]}
          save={() => send(undoRequest(ask.correction.id))}
        />
      );
  }
}

/** Rejects a check-in or check-out, or accepts one the phone was refused with or HR has rejected. Both need a reason. */
function DecideSheet({ punch, yes, about, busy, send, onClose }: { punch: Punch; yes: boolean; about: string; busy: boolean; send: (request: HrRequest) => Promise<Answered | null>; onClose: () => void }) {
  const what = punchName(punch);
  return (
    <HrActionSheet
      title={`${yes ? 'Accept' : 'Reject'} this ${what}?`}
      about={about}
      busy={busy}
      onClose={onClose}
      label={`${yes ? 'Accept' : 'Reject'} the ${what}`}
      danger={!yes}
      done={`The ${what} is ${yes ? 'accepted' : 'rejected'}`}
      follows={[yes ? `Then the ${what} counts, and the day is worked out again with it.` : `Then the ${what} no longer counts, and the day is worked out again without it. It stays on record.`]}
      reasonHint={yes ? IN_HISTORY : 'Required. The person can read it.'}
      save={(reason) => send(decideRequest([punch.id], yes, { undecided: !punch.decision, reason }))}
    />
  );
}
