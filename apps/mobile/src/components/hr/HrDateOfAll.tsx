import { useState } from 'react';
import { Platform } from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { fromDateString, toDateString } from '@/components/DateField';
import { Button } from '@/components/ui';
import { monthDays } from '@/lib/hr/attendance-month';

/** Chooses one date of a month for everybody in the list. A day still to come has nothing to change. */
export function HrDateOfAll({ month, today, loading, onPick }: { month: string; today: string; /** The people of that date are being looked up. */ loading: boolean; onPick: (date: string) => void }) {
  const [open, setOpen] = useState(false);
  const { first, last } = monthDays(month);
  const latest = last < today ? last : today;
  function onPicked(event: DateTimePickerEvent, date?: Date) {
    // Android closes the dialog itself; iOS shows it inline until dismissed.
    if (Platform.OS === 'android') setOpen(false);
    if (event.type === 'set' && date) onPick(toDateString(date));
  }
  return (
    <>
      <Button label="A date for everybody" icon="calendar-number-outline" variant="secondary" size="sm" fullWidth={false} loading={loading} onPress={() => setOpen(true)} />
      {open ? <DateTimePicker mode="date" value={fromDateString(latest) ?? new Date()} minimumDate={fromDateString(first)} maximumDate={fromDateString(latest)} onChange={onPicked} /> : null}
    </>
  );
}
