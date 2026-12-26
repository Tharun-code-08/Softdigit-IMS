import { useState } from 'react';
import { useTakeBackHolidayWork } from '@/hooks/use-hr-extra';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDay } from '../data/dates';
import { Banner } from '../ui/basics';
import { Confirm } from '../ui/dialogs';
import { choiceText, isOtherDayTooOld } from './extra-text';
import type { HolidayLine } from './ExtraWindow';

/** Takes back what was entered for work on a holiday. The other day is what it was before, or stays free. */
export function TakeBackDialog({ keepDayOff, line: { about, work }, onClose }: { keepDayOff: boolean; line: HolidayLine; onClose: () => void }) {
  const takeBack = useTakeBackHolidayWork();
  const [problem, setProblem] = useState('');
  const { choice } = work;
  if (!choice) return null;
  const { id, otherDay } = choice;
  const isTooOld = isOtherDayTooOld(otherDay);

  async function submit() {
    setProblem('');
    try {
      await takeBack.mutateAsync({ id, keepDayOff: keepDayOff || isTooOld });
      showActionSuccess({ message: keepDayOff ? 'Choice taken back. The day stays free' : 'Choice taken back' });
      onClose();
    } catch (err: unknown) {
      setProblem(getApiErrorMessage(err, 'That was not saved. Try again.'));
    }
  }

  const day = otherDay && formatDay(otherDay);
  // With this problem the day can be a holiday or a weekly day off by now.
  const becomes = work.problem === 'OTHER_DAY' ? 'becomes what the roster has without this choice: a shift, a holiday or a weekly day off.' : 'gets its shift back in the roster.';
  return (
    <Confirm
      title={keepDayOff ? 'Keep the free day?' : 'Take this choice back?'}
      subtitle={about}
      confirmLabel={keepDayOff ? 'Keep the free day' : 'Take back'}
      busyLabel={keepDayOff ? 'Saving' : 'Taking back'}
      cancelLabel="Go back"
      danger={!keepDayOff}
      busy={takeBack.isPending}
      onClose={onClose}
      onConfirm={() => void submit()}
    >
      <p className="hr-body">
        {choiceText(choice)}. {keepDayOff ? 'The choice no longer counts.' : work.counts ? 'Then somebody has to choose again.' : 'Then nothing is left to choose for this holiday.'}
      </p>
      {day && (
        <p className="hr-body">
          {isTooOld
            ? `${day} is too old to change, so it stays as it is in the roster.`
            : keepDayOff ? `${day} stays a day off in the roster.` : `${day} ${becomes} If somebody has changed that day since, it stays as it is.`}
        </p>
      )}
      {problem && <Banner tone="danger" title={problem} />}
    </Confirm>
  );
}
