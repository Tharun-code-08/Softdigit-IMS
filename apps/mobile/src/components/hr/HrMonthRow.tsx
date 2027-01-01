import { router } from 'expo-router';
import { HrFold } from '@/components/hr/HrFold';
import { HrMonthCalendar } from '@/components/hr/HrMonthCalendar';
import { HrSection, HrStatuses, HrText } from '@/components/hr/HrParts';
import { Button } from '@/components/ui';
import { chosenOf, chosenText, daysToChoose, MONTH_WORDS, monthText, workingDays, type ChosenDay, type ChosenDays } from '@/lib/hr/attendance-month';
import type { MonthRow } from '@/lib/hr/attendance-types';
import { employeePath } from '@/lib/hr/hr-links';
import { dayPage } from '@/lib/hr/hr-pages';
import { openHrAddress } from '@/lib/hr/open-page';

type Props = {
  row: MonthRow;
  today: string;
  /** The person was asked for alone, so the calendar is open from the start. */
  isAlone: boolean;
  /** Left out while days are opened, not chosen. */
  choosing?: { chosen: ChosenDays; onToggle: (days: ChosenDay[]) => void };
};

/** The month of one person: how often they were absent or late, and after a tap every day of it. */
export function HrMonthRow({ row, today, isAlone, choosing }: Props) {
  const working = choosing ? workingDays(row) : [];
  const count = choosing ? chosenOf(row, choosing.chosen) : 0;
  const text = [monthText(row), count > 0 && chosenText(count)].filter(Boolean).join('\n');
  const statuses = row.waiting > 0 ? (['for-hr'] as const) : [];
  const details = [row.employeeCode, row.designation, row.shop?.name ?? 'No shop'].filter(Boolean).join(' · ');
  const body = (
    <>
      {choosing && working.length > 0 ? <Button label={MONTH_WORDS.allWorkingDays} icon="checkbox-outline" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Choose all working days of ${row.name}`} onPress={() => choosing.onToggle(working)} /> : null}
      <HrMonthCalendar
        row={row}
        today={today}
        chosen={choosing?.chosen}
        onPress={(day) => (choosing ? choosing.onToggle(daysToChoose(row, [day])) : router.push(dayPage({ employeeId: row.employeeId, date: day.date })))}
      />
      {choosing ? null : <Button label="Open the employee" icon="person-outline" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Open the employee ${row.name}`} onPress={() => openHrAddress(employeePath(row.employeeId))} />}
    </>
  );
  if (!isAlone) return <HrFold title={row.name} summary={`${details}\n${text}`} statuses={statuses}>{body}</HrFold>;
  return (
    <HrSection title={row.name}>
      <HrText tone="muted">{details}</HrText>
      <HrText>{text}</HrText>
      <HrStatuses statuses={statuses} />
      {body}
    </HrSection>
  );
}
