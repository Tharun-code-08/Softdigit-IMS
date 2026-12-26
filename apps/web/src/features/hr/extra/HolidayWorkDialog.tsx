import { useState } from 'react';
import { useSetHolidayWork, type HolidayChoice, type MadeBy } from '@/hooks/use-hr-extra';
import { showActionSuccess } from '@/lib/action-feedback';
import { NOT_DONE } from '../attendance/ResultLines';
import { formatDay } from '../data/dates';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button, Note } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { SelectField } from '../ui/fields';
import { holidayText, PAY_NOTE } from './extra-text';
import type { HolidayLine } from './ExtraWindow';

const WHO: { value: MadeBy; label: string }[] = [{ value: 'PERSON', label: 'The person chose it' }, { value: 'NONE_MADE', label: 'The person did not choose' }];

/** Writes down what somebody gets for work on a paid holiday: double pay, or another day off. */
export function HolidayWorkDialog({ choice, line: { employeeId, date, about, work }, onClose }: { choice: HolidayChoice; line: HolidayLine; onClose: () => void }) {
  const save = useSetHolidayWork();
  const isPay = choice === 'DOUBLE_PAY';
  const [madeBy, setMadeBy] = useState<MadeBy | ''>(isPay ? '' : 'PERSON');
  const [otherDay, setOtherDay] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);

  async function submit() {
    const fields = { ...(!madeBy && { madeBy: 'Say who chose.' }), ...(!isPay && !otherDay && { otherDay: 'Choose a day.' }) };
    setProblem({ fields, window: '' });
    if (!madeBy || Object.keys(fields).length > 0) return;
    try {
      const [line] = (await save.mutateAsync([{ employeeId, date, choice, madeBy, ...(!isPay && { otherDay }) }])).results;
      if (!line?.ok) return setProblem({ fields: {}, window: line?.problem ?? NOT_DONE });
      showActionSuccess({ message: isPay ? 'Double pay entered' : `Day off entered: ${formatDay(otherDay)}` });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, [isPay ? 'madeBy' : 'otherDay']));
    }
  }

  return (
    <Modal
      title={isPay ? 'Double pay for this holiday?' : 'Another day off for this holiday?'}
      subtitle={about}
      busy={save.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={(
        <>
          <CancelButton busy={save.isPending} onClick={onClose} />
          <Button type="submit" busy={save.isPending && 'Saving'}>{isPay ? 'Enter double pay' : 'Give the day off'}</Button>
        </>
      )}
    >
      <p className="hr-body">{holidayText(work)}. The person chooses between double pay, and normal pay with another paid day off.</p>
      {isPay ? (
        <SelectField label="Who chose" placeholder="Choose" helper="Without a choice of the person it is double pay." value={madeBy} onChange={(value) => setMadeBy(value as MadeBy)} options={WHO} error={problem.fields.madeBy} />
      ) : (
        <>
          <SelectField
            label="The day off"
            placeholder="Choose the day the person wants"
            helper="Days with a shift, at most 3 days before or after the holiday."
            value={otherDay}
            onChange={setOtherDay}
            options={work.otherDays.map((day) => ({ value: day, label: formatDay(day) }))}
            error={problem.fields.otherDay}
          />
          <Note icon="calendar">That day becomes a day off in the roster. Nobody gets a message about it, so tell the person.</Note>
        </>
      )}
      {isPay && <Note icon="info">{PAY_NOTE}</Note>}
      <Note icon="info">The written notice before work on a holiday is not stored or printed here.</Note>
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}
