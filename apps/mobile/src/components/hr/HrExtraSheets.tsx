import { useState } from 'react';
import { HrActionSheet } from '@/components/hr/HrActionSheet';
import { HrReasonField } from '@/components/hr/HrFields';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { showToast } from '@/components/Toast';
import { Button, Input } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrWindow } from '@/hooks/use-hr-window';
import { outcomeOf, type HrRequest } from '@/lib/hr/answer-request';
import type { MadeBy } from '@/lib/hr/attendance-types';
import { formatDay } from '@/lib/hr/dates';
import { confirmExtraRequest, holidayWorkRequest, takeBackChoiceRequest } from '@/lib/hr/day-requests';
import { lengthText } from '@/lib/hr/day-text';
import type { ExtraAsk, ExtraLine, HolidayLine } from '@/lib/hr/extra-steps';
import { choiceText, holidayText, isOtherDayTooOld, minutesIn, partText, PAY_NOTE, warningText } from '@/lib/hr/extra-text';

/** `sendAs`: the name under which the sender knows this line or day. */
type Sending = { sendAs: string; sender: HrSender; onClose: () => void };

/** The window for what was pressed about extra time or work on a holiday, in Approvals and on the page of a day. */
export function HrExtraSheet({ ask, ...sending }: Sending & { ask: ExtraAsk }) {
  if (ask.step === 'CONFIRM') return <ConfirmExtraSheet line={ask.line} {...sending} />;
  if (ask.step === 'DOUBLE_PAY' || ask.step === 'OTHER_DAY') return <ChoiceSheet isPay={ask.step === 'DOUBLE_PAY'} line={ask.line} {...sending} />;
  return <TakeBackSheet keepDayOff={ask.step === 'KEEP_DAY_OFF'} line={ask.line} {...sending} />;
}

/** Sends one thing and answers why it was not done, or null. Undefined: something about it is under way already. */
async function sendOne({ sender, sendAs }: Pick<Sending, 'sender' | 'sendAs'>, request: HrRequest): Promise<string | null | undefined> {
  const sent = await sender.send<unknown>([sendAs], request);
  return sent ? outcomeOf(request, sent.data).problem : undefined;
}

/** All of the extra time of one line, or less with a reason. */
function ConfirmExtraSheet({ line: { employeeId, about, extra }, sendAs, sender, onClose }: Sending & { line: ExtraLine }) {
  const { found, part, confirmed, warnings } = extra;
  const [typed, setTyped] = useState(String(confirmed?.minutes ?? found));
  const [reason, setReason] = useState(confirmed?.reason ?? '');
  const minutes = minutesIn(typed, found);
  const isLess = minutes !== null && minutes < found;
  const { problem, sending, submit } = useHrWindow(['minutes', ...(isLess ? ['reason'] : [])]);

  const press = () =>
    submit(
      {
        ...(minutes === null && { minutes: `Enter whole minutes from 0 to ${found}. If they worked longer, correct the times of the day.` }),
        ...(isLess && !reason.trim() && { reason: 'Write why.' }),
      },
      async () => {
        const refused = await sendOne({ sender, sendAs }, confirmExtraRequest([{ employeeId, extra, minutes: minutes ?? found, ...(isLess && { reason: reason.trim() }) }]));
        if (refused !== null) return refused;
        showToast('Extra time confirmed');
        onClose();
      },
    );

  return (
    <HrSheet
      title="Confirm extra time?"
      subtitle={`${about}, ${partText(part)}`}
      busy={sending}
      endIsNew={problem.window || problem.fields.reason}
      onClose={onClose}
      footer={<Footer label="Confirm" sending={sending} busy={sender.isBusy(sendAs)} onPress={() => void press()} onClose={onClose} />}
    >
      {warnings.map((warning) => <HrSheetText key={warning} tone="warning">{warningText(warning)}</HrSheetText>)}
      <HrSheetText>{`The ${partText(part)} is ${lengthText(found)}. When the times of the day change, it comes back to HR.`}</HrSheetText>
      <Input
        label="Minutes to confirm"
        keyboardType="number-pad"
        maxLength={5}
        value={typed}
        onChangeText={setTyped}
        hint={minutes === null ? `From 0 to ${found}.` : `${lengthText(minutes)}. Found: ${found} minutes.`}
        error={problem.fields.minutes}
      />
      {isLess ? (
        <>
          <HrSheetText tone="warning">Time that was really worked has to be paid. Extra time has to be paid at double the wage. What you do not confirm counts as normal work.</HrSheetText>
          <HrReasonField hint="Required. It stands in the change history." value={reason} onChange={setReason} error={problem.fields.reason} />
        </>
      ) : null}
      <HrSheetText>{PAY_NOTE}</HrSheetText>
      {problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}

const WHO: { value: MadeBy; label: string }[] = [{ value: 'PERSON', label: 'The person chose it' }, { value: 'NONE_MADE', label: 'The person did not choose' }];

/** Writes down what somebody gets for work on a paid holiday: double pay, or another day off. */
function ChoiceSheet({ isPay, line: { employeeId, date, about, work }, sendAs, sender, onClose }: Sending & { isPay: boolean; line: HolidayLine }) {
  const [madeBy, setMadeBy] = useState<MadeBy | ''>(isPay ? '' : 'PERSON');
  const [otherDay, setOtherDay] = useState('');
  const { problem, sending, submit } = useHrWindow([isPay ? 'madeBy' : 'otherDay']);

  const press = () =>
    submit({ ...(!madeBy && { madeBy: 'Say who chose.' }), ...(!isPay && !otherDay && { otherDay: 'Choose a day.' }) }, async () => {
      if (!madeBy) return;
      const choice = isPay ? { choice: 'DOUBLE_PAY' as const, madeBy } : { choice: 'OTHER_DAY' as const, madeBy, otherDay };
      const refused = await sendOne({ sender, sendAs }, holidayWorkRequest({ employeeId, date }, choice));
      if (refused !== null) return refused;
      showToast(isPay ? 'Double pay entered' : `Day off entered: ${formatDay(otherDay)}`);
      onClose();
    });

  return (
    <HrSheet
      title={isPay ? 'Double pay for this holiday?' : 'Another day off for this holiday?'}
      subtitle={about}
      busy={sending}
      endIsNew={problem.window}
      onClose={onClose}
      footer={<Footer label={isPay ? 'Enter double pay' : 'Give the day off'} sending={sending} busy={sender.isBusy(sendAs)} onPress={() => void press()} onClose={onClose} />}
    >
      <HrSheetText>{`${holidayText(work)}. The person chooses between double pay, and normal pay with another paid day off.`}</HrSheetText>
      {isPay ? (
        <>
          <SelectField label="Who chose" placeholder="Choose" value={madeBy} onChange={(value) => setMadeBy(value as MadeBy)} options={WHO} error={problem.fields.madeBy} />
          <HrSheetText>Without a choice of the person it is double pay.</HrSheetText>
          <HrSheetText>{PAY_NOTE}</HrSheetText>
        </>
      ) : (
        <>
          <SelectField
            label="The day off"
            placeholder="Choose the day the person wants"
            value={otherDay}
            onChange={setOtherDay}
            options={work.otherDays.map((day) => ({ value: day, label: formatDay(day) }))}
            error={problem.fields.otherDay}
          />
          <HrSheetText>Days with a shift, at most 3 days before or after the holiday. That day becomes a day off in the roster. Nobody gets a message about it, so tell the person.</HrSheetText>
        </>
      )}
      <HrSheetText>The written notice before work on a holiday is not stored or printed here.</HrSheetText>
      {problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}

/** Takes back what was entered for work on a holiday. The other day is what the roster has without it, or stays as it is. */
function TakeBackSheet({ keepDayOff, line: { about, work }, sendAs, sender, onClose }: Sending & { keepDayOff: boolean; line: HolidayLine }) {
  const { choice, counts } = work;
  if (!choice) return null;
  const { id, otherDay } = choice;
  const isTooOld = isOtherDayTooOld(otherDay);
  const day = otherDay && formatDay(otherDay);
  const request = takeBackChoiceRequest(id, keepDayOff || isTooOld);
  // Nobody is promised a shift or a free day: the roster can have changed since, and the line does not always say so.
  const ofTheDay = isTooOld
    ? `${day} is too old to change, so it stays as it is in the roster.`
    : keepDayOff ? `${day} stays as it is in the roster.` : `${day} becomes what the roster has without this choice. If somebody has changed that day since, it stays as it is.`;
  return (
    <HrActionSheet
      title={keepDayOff ? 'Keep the free day?' : 'Take this choice back?'}
      about={about}
      follows={[
        `${choiceText(choice)}. ${keepDayOff ? 'The choice no longer counts.' : counts ? 'Then somebody has to choose again.' : 'Then nothing is left to choose for this holiday.'}`,
        ...(day ? [ofTheDay] : []),
      ]}
      label={keepDayOff ? 'Keep the free day' : 'Take back'}
      danger={!keepDayOff}
      busy={sender.isBusy(sendAs)}
      save={async () => {
        const sent = await sender.send<unknown>([sendAs], request);
        return sent && outcomeOf(request, sent.data);
      }}
      done={keepDayOff ? 'Choice taken back. The roster stays as it is' : 'Choice taken back'}
      onClose={onClose}
    />
  );
}

function Footer({ label, sending, busy, onPress, onClose }: { label: string; sending: boolean; busy: boolean; onPress: () => void; onClose: () => void }) {
  return (
    <>
      <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
      <Button label={label} size="sm" loading={sending} disabled={busy} onPress={onPress} />
    </>
  );
}
