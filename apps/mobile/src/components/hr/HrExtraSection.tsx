import { HrButtons, HrItem, HrLocked, HrSection, HrStatus, HrText } from '@/components/hr/HrParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { Button } from '@/components/ui';
import type { DayExtra, ExtraTime, HolidayWork, PersonDay } from '@/lib/hr/attendance-types';
import { stampText } from '@/lib/hr/clock';
import { formatDay } from '@/lib/hr/dates';
import { holidaySteps, type ExtraAsk, type HolidayStep } from '@/lib/hr/extra-steps';
import { BEFORE_EXTRA, choiceText, confirmedText, EXTRA_FROM, foundText, holidayText, madeByText, NO_OTHER_DAY, partText, problemText, warningText, weekText } from '@/lib/hr/extra-text';

type Props = { person: PersonDay; extra: DayExtra; /** Whoever is here can decide about it now. */ mayDecide: boolean; busy: boolean; onAsk: (ask: ExtraAsk) => void };

/** The part of a day about extra time and work on a holiday. */
export function HrExtraSection({ person: { employeeId, name, day, waiting, request, canChange }, extra, mayDecide, busy, onAsk }: Props) {
  const { times, holidayWork, canDecide, exempt, week } = extra;
  const line = { employeeId, date: day.date, about: `${name}, ${formatDay(day.date)}` };
  const warnings = [...new Set(times.flatMap((time) => time.warnings))];
  const nothingText = day.date < EXTRA_FROM ? BEFORE_EXTRA : waiting || request ? 'Extra time is worked out once this day is settled.' : 'No extra time to confirm on this day.';
  const waits = times.some((time) => time.waits) || holidayWork?.waits;
  return (
    <HrSection title="Extra time">
      {warnings.length > 0 ? <HrSheetText tone="warning">{warnings.map(warningText).join('\n')}</HrSheetText> : null}
      {times.map((time, index) => (
        <HrItem key={time.part} first={index === 0}>
          <Time time={time} busy={busy} onConfirm={mayDecide ? () => onAsk({ step: 'CONFIRM', line: { ...line, extra: time } }) : undefined} />
        </HrItem>
      ))}
      {holidayWork ? (
        <HrItem first={times.length === 0}>
          <Holiday work={holidayWork} busy={busy} about={line.about} onStep={mayDecide ? (step) => onAsk({ step, line: { ...line, work: holidayWork } }) : undefined} />
        </HrItem>
      ) : null}
      {times.length === 0 && !exempt ? <HrText>{nothingText}</HrText> : null}
      <HrText>{weekText(week)}</HrText>
      <HrText tone="muted">
        {exempt
          ? 'The legal group of this person has no extra time here, and no choice after work on a holiday.'
          : 'Extra time is what goes over 8 h on a day, or over 48 h in a week from Sunday to Saturday. The part of the week stands on the Saturday, once every day of the week is settled.'}
      </HrText>
      {waits && canChange && !canDecide ? <HrLocked>Nobody decides about their own time. Somebody else from HR or the Owner does it.</HrLocked> : null}
    </HrSection>
  );
}

const toldText = ({ by, at }: { by: string | null; at: string }) => `${by ?? 'A former user'}, ${stampText(at)}`;

function Time({ time, busy, onConfirm }: { time: ExtraTime; busy: boolean; onConfirm?: () => void }) {
  const { part, found, confirmed, waits } = time;
  return (
    <>
      <HrText tone="strong">{foundText(time)}</HrText>
      {confirmed ? <HrStatus status="confirmed" /> : waits ? <HrStatus status="for-hr" /> : null}
      {confirmed ? <HrText>{`Confirmed: ${confirmedText(confirmed.minutes, found)}${confirmed.reason ? `. “${confirmed.reason}”` : ''}`}</HrText> : null}
      {confirmed ? <HrText tone="muted">{toldText(confirmed)}</HrText> : null}
      {!confirmed && !waits ? <HrText>Nobody confirmed it in time, so it counts as normal work.</HrText> : null}
      {onConfirm && confirmed ? <Button label="Change" variant="secondary" size="sm" fullWidth={false} disabled={busy} accessibilityLabel={`Change the confirmed ${partText(part)}`} onPress={onConfirm} /> : null}
      {onConfirm && !confirmed && waits ? <Button label="Confirm extra time" size="sm" fullWidth={false} disabled={busy} accessibilityLabel={`Confirm ${partText(part)}`} onPress={onConfirm} /> : null}
    </>
  );
}

function Holiday({ work, busy, about, onStep }: { work: HolidayWork; busy: boolean; about: string; onStep?: (step: HolidayStep) => void }) {
  const { choice, problem, waits, otherDays } = work;
  const open = waits ? 'Ask the person: double pay, or normal pay and another paid day off.' : 'No choice was entered in time, so it counts as double pay.';
  return (
    <>
      <HrText tone="strong">{`Work on a holiday: ${holidayText(work)}`}</HrText>
      {waits ? <HrStatus status="for-hr" /> : null}
      {problem ? <HrSheetText tone="warning">{problemText(problem)}</HrSheetText> : null}
      {choice ? <HrText>{`${choiceText(choice)}. ${madeByText(choice.madeBy)}.`}</HrText> : <HrText>{waits && otherDays.length === 0 ? `${open} ${NO_OTHER_DAY}` : open}</HrText>}
      {choice ? <HrText tone="muted">{toldText(choice)}</HrText> : null}
      {onStep ? (
        <HrButtons>
          {holidaySteps(work).map(({ step, label }) => <Button key={step} label={label} variant="secondary" size="sm" fullWidth={false} disabled={busy} accessibilityLabel={`${label}: ${about}`} onPress={() => onStep(step)} />)}
        </HrButtons>
      ) : null}
    </>
  );
}
