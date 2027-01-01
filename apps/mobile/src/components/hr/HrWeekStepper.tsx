import { useState } from 'react';
import { Platform } from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { fromDateString, toDateString } from '@/components/DateField';
import { HrStepper } from '@/components/hr/HrSteppers';
import { addDays, formatWeek, mondayOf } from '@/lib/hr/dates';

/** A week, by its Monday. A tap on it opens a calendar, and any day of a week chooses that week. */
export function HrWeekStepper({ value, onChange }: { value: string; onChange: (monday: string) => void }) {
  const [open, setOpen] = useState(false);
  const to = (days: number) => () => onChange(addDays(value, days));
  function onPicked(event: DateTimePickerEvent, date?: Date) {
    // Android closes the dialog itself; iOS shows it inline until dismissed.
    if (Platform.OS === 'android') setOpen(false);
    if (event.type === 'set' && date) onChange(mondayOf(toDateString(date)));
  }
  return (
    <>
      <HrStepper label="Week" text={formatWeek(value)} back={{ label: 'The week before', onPress: to(-7) }} on={{ label: 'The week after', onPress: to(7) }} onOpen={() => setOpen(true)} />
      {open ? <DateTimePicker mode="date" value={fromDateString(value) ?? new Date()} onChange={onPicked} /> : null}
    </>
  );
}
