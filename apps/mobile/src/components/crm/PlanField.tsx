import { StyleSheet, View } from 'react-native';
import { DateField } from '@/components/DateField';
import { FilterChips } from '@/components/FilterChips';
import { HrTimeField } from '@/components/hr/HrFields';
import { Words } from '@/components/crm/bits';
import { dayFromToday, NOT_PLANNED, plainDayText, plannedFor, type DayTime } from '@/lib/crm/when';
import { spacing } from '@/theme';

/** A day and a time that are still to come: one tap for the usual ones, and the calendar for the rest. */
export function PlanField({ label = 'Next follow-up', value, onChange, optional = true, error }: { label?: string; value: DayTime; onChange: (value: DayTime) => void; optional?: boolean; error?: string }) {
  const days = [
    { value: dayFromToday(0), label: 'Today' },
    { value: dayFromToday(1), label: 'Tomorrow' },
    { value: dayFromToday(3), label: 'In 3 days' },
    { value: dayFromToday(7), label: 'In a week' },
    ...(optional ? [{ value: 'none', label: 'None' }] : []),
  ];
  return (
    <View style={styles.field}>
      <Words tone="strong">{label}</Words>
      <FilterChips options={days} value={value.day || (optional ? 'none' : '')} onChange={(day) => onChange(day === 'none' ? NOT_PLANNED : plannedFor(day))} />
      {value.day || !optional ? (
        <>
          <DateField label="Date" value={value.day} onChange={(day) => onChange(value.time ? { ...value, day } : plannedFor(day))} minimumDate={new Date()} format={plainDayText} error={error} />
          <HrTimeField label="Time" value={value.time} start="10:00" onChange={(time) => onChange({ ...value, time })} />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ field: { gap: spacing.xs } });
