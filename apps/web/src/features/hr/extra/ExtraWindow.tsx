import type { DayRef } from '@/hooks/use-attendance';
import type { ExtraTime, HolidayChoice, HolidayWork } from '@/hooks/use-hr-extra';
import { Button } from '../ui/basics';
import { ConfirmExtraDialog } from './ConfirmExtraDialog';
import { HolidayWorkDialog } from './HolidayWorkDialog';
import { TakeBackDialog } from './TakeBackDialog';

/** `about` names the person and the day. */
export type ExtraLine = DayRef & { about: string; extra: ExtraTime };
export type HolidayLine = DayRef & { about: string; work: HolidayWork };
/** What HR has pressed, in Approvals and in the panel of a day. */
export type ExtraAsk =
  | { what: 'CONFIRM'; lines: ExtraLine[] }
  | { what: 'CHOOSE'; choice: HolidayChoice; line: HolidayLine }
  | { what: 'TAKE_BACK'; keepDayOff: boolean; line: HolidayLine };

export function ExtraWindow({ ask, onClose }: { ask: ExtraAsk; onClose: () => void }) {
  if (ask.what === 'CONFIRM') return <ConfirmExtraDialog lines={ask.lines} onClose={onClose} />;
  if (ask.what === 'CHOOSE') return <HolidayWorkDialog choice={ask.choice} line={ask.line} onClose={onClose} />;
  return <TakeBackDialog keepDayOff={ask.keepDayOff} line={ask.line} onClose={onClose} />;
}

/** What can be done about work on a holiday as it stands. Nothing for a day without a choice that is over for good. */
export function HolidayButtons({ line, onAsk }: { line: HolidayLine; onAsk: (ask: ExtraAsk) => void }) {
  const { about, work: { choice, problem, waits, otherDays } } = line;
  if (choice) {
    const takeBack = (keepDayOff: boolean) => () => onAsk({ what: 'TAKE_BACK', keepDayOff, line });
    return (
      <>
        <Button look="secondary" size="small" aria-label={`Take back: ${about}`} onClick={takeBack(false)}>Take back</Button>
        {problem === 'NO_WORK' && <Button look="secondary" size="small" aria-label={`Keep the free day: ${about}`} onClick={takeBack(true)}>Keep the free day</Button>}
      </>
    );
  }
  if (!waits) return null;
  const choose = (what: HolidayChoice) => () => onAsk({ what: 'CHOOSE', choice: what, line });
  return (
    <>
      <Button look="secondary" size="small" aria-label={`Double pay: ${about}`} onClick={choose('DOUBLE_PAY')}>Double pay</Button>
      {otherDays.length > 0 && <Button look="secondary" size="small" aria-label={`Other day off: ${about}`} onClick={choose('OTHER_DAY')}>Other day off</Button>}
    </>
  );
}
