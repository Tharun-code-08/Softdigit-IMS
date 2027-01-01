import { HrFold } from '@/components/hr/HrFold';
import { HrButtons, HrItem, HrSection, HrStatuses, HrText } from '@/components/hr/HrParts';
import { HrRosterDays } from '@/components/hr/HrRosterDays';
import { Button } from '@/components/ui';
import { employeePath } from '@/lib/hr/hr-links';
import { openHrAddress } from '@/lib/hr/open-page';
import { dayText, usualText, weekText } from '@/lib/hr/roster-text';
import type { RosterDay, RosterRow, UsualShift } from '@/lib/hr/roster-types';
import { shortDay } from '@/lib/hr/shift-text';

/** What somebody who may change the roster can press. */
export type RosterActions = {
  openDay: (row: RosterRow, day: RosterDay) => void;
  changeUsual: (row: RosterRow) => void;
  /** Whose usual shift is on its way, for the window that `changeUsual` opens. */
  reading: string | null;
  takeBack: (row: RosterRow, usual: UsualShift) => void;
};

/**
 * One person of the roster: the week in a line, or the one day that was asked for, and after a tap each day by itself with the
 * usual shift and the changes that are coming. `isAlone`: nobody else was found, so the week is open from the start.
 */
export function HrRosterRow({ row, today, day, isAlone, actions }: { row: RosterRow; today: string; day?: string; isAlone: boolean; actions?: RosterActions }) {
  const { name, days, usual, coming } = row;
  const shown = day ? days.filter(({ date }) => date === day) : days;
  const details = [row.employeeCode, row.designation, row.shop?.name ?? 'No shop'].filter(Boolean).join(' · ');
  const text = day ? shown.map(dayText).join('') : weekText(days);
  const statuses = shown.some(({ kind }) => kind === 'NO_SHIFT') ? (['no-shift'] as const) : [];
  const body = (
    <>
      <HrRosterDays name={name} days={days} today={today} onPress={actions && ((one) => actions.openDay(row, one))} />
      <HrText tone="muted">{usual ? `Usual: ${usualText(usual)}` : 'No usual shift'}</HrText>
      {coming.map((one) => {
        const from = shortDay(one.from, today);
        return (
          <HrItem key={one.id} first={false}>
            <HrText>{`From ${from}: ${usualText(one)}`}</HrText>
            {actions ? <Button label="Take it back" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Take it back: the change for ${name} from ${from}`} onPress={() => actions.takeBack(row, one)} /> : null}
          </HrItem>
        );
      })}
      <HrButtons>
        {actions ? <Button label="Change the usual shift" icon="calendar-outline" variant="secondary" size="sm" fullWidth={false} loading={actions.reading === row.employeeId} disabled={actions.reading !== null} accessibilityLabel={`Change the usual shift of ${name}`} onPress={() => actions.changeUsual(row)} /> : null}
        <Button label="Open the employee" icon="person-outline" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Open the employee ${name}`} onPress={() => openHrAddress(employeePath(row.employeeId))} />
      </HrButtons>
    </>
  );
  if (!isAlone) return <HrFold title={name} summary={`${details}\n${text}`} statuses={statuses}>{body}</HrFold>;
  return (
    <HrSection title={name}>
      <HrText tone="muted">{details}</HrText>
      <HrStatuses statuses={statuses} />
      {body}
    </HrSection>
  );
}
