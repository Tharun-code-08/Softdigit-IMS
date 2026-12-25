import type { ReactNode } from 'react';
import type { PersonDay } from '@/hooks/use-attendance';
import type { DayExtra, ExtraTime, HolidayWork } from '@/hooks/use-hr-extra';
import { stampText } from '../attendance/clock';
import { formatDay } from '../data/dates';
import { Badge, Banner, Button, Note } from '../ui/basics';
import { BEFORE_EXTRA, choiceText, confirmedText, EXTRA_FROM, foundText, holidayText, madeByText, NO_OTHER_DAY, partText, PROBLEM, WARNING, weekText } from './extra-text';
import { HolidayButtons, type ExtraAsk } from './ExtraWindow';

type ExtraSectionProps = { person: PersonDay; extra: DayExtra; onAsk: (ask: ExtraAsk) => void };

/** The part of the panel about extra time and work on a holiday. */
export function ExtraSection({ person: { employeeId, name, day, waiting, request, canChange }, extra, onAsk }: ExtraSectionProps) {
  const { times, holidayWork, canDecide, exempt, week } = extra;
  const line = { employeeId, date: day.date, about: `${name}, ${formatDay(day.date)}` };
  const warnings = [...new Set(times.flatMap((time) => time.warnings))];
  const nothingText = day.date < EXTRA_FROM ? BEFORE_EXTRA : waiting || request ? 'Extra time is worked out once this day is settled.' : 'No extra time to confirm on this day.';
  const waits = times.some((time) => time.waits) || holidayWork?.waits;
  return (
    <section aria-label="Extra time" className="flex flex-col gap-3 rounded-hr-control border border-hr-line px-4 py-3">
      {warnings.length > 0 && <Banner tone="warning" title="Look at the hours" message={warnings.map((warning) => <span key={warning} className="block">{WARNING[warning]}</span>)} />}
      {times.map((time) => <Time key={time.part} time={time} onConfirm={canDecide ? () => onAsk({ what: 'CONFIRM', lines: [{ ...line, extra: time }] }) : undefined} />)}
      {holidayWork && (
        <Holiday work={holidayWork}>
          {canDecide && <HolidayButtons line={{ ...line, work: holidayWork }} onAsk={onAsk} />}
        </Holiday>
      )}
      {times.length === 0 && !exempt && <p className="hr-sub">{nothingText}</p>}
      <p className="hr-foot">{weekText(week)}</p>
      <p className="hr-foot text-hr-muted">
        {exempt
          ? 'The legal group of this person has no extra time here, and no choice after work on a holiday.'
          : 'Extra time is what goes over 8 h on a day, or over 48 h in a week from Sunday to Saturday. The part of the week stands on the Saturday, once every day of the week is settled.'}
      </p>
      {waits && canChange && !canDecide && <Note icon="lock">Nobody decides about their own time. Somebody else from HR or the Owner does it.</Note>}
    </section>
  );
}

const Told = ({ by, at }: { by: string | null; at: string }) => <p className="hr-foot text-hr-muted">{by ?? 'A former user'}, {stampText(at)}</p>;

function Time({ time, onConfirm }: { time: ExtraTime; onConfirm?: () => void }) {
  const { part, found, confirmed, waits } = time;
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="hr-body-medium flex flex-wrap items-center gap-2">{foundText(time)} {confirmed ? <Badge status="confirmed" /> : waits && <Badge status="for-hr" />}</p>
      {confirmed && (
        <div>
          <p className="hr-sub">Confirmed: {confirmedText(confirmed.minutes, found)}</p>
          {confirmed.reason && <p className="hr-foot wrap-anywhere">“{confirmed.reason}”</p>}
          <Told {...confirmed} />
        </div>
      )}
      {!confirmed && !waits && <p className="hr-sub">Nobody confirmed it in time, so it counts as normal work.</p>}
      {onConfirm && (confirmed
        ? <Button look="secondary" size="small" aria-label={`Change the confirmed ${partText(part)}`} onClick={onConfirm}>Change</Button>
        : waits && <Button size="small" aria-label={`Confirm ${partText(part)}`} onClick={onConfirm}>Confirm extra time</Button>)}
    </div>
  );
}

function Holiday({ work, children }: { work: HolidayWork; children: ReactNode }) {
  const { choice, problem, waits, otherDays } = work;
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="hr-body-medium flex flex-wrap items-center gap-2">Work on a holiday: {holidayText(work)} {waits && <Badge status="for-hr" />}</p>
      {problem && <Banner tone="warning" title={PROBLEM[problem]} />}
      {choice ? (
        <div>
          <p className="hr-sub">{choiceText(choice)}. {madeByText(choice.madeBy)}.</p>
          <Told {...choice} />
        </div>
      ) : (
        <p className="hr-sub">
          {waits ? 'Ask the person: double pay, or normal pay and another paid day off.' : 'No choice was entered in time, so it counts as double pay.'}
          {waits && otherDays.length === 0 && ` ${NO_OTHER_DAY}`}
        </p>
      )}
      <div className="flex flex-wrap gap-2 empty:hidden">{children}</div>
    </div>
  );
}
