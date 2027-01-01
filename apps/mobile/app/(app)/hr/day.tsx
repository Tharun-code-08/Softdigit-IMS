import { useLocalSearchParams } from 'expo-router';
import { HrAttendanceOnly } from '@/components/hr/HrAttendanceOnly';
import { HrDay } from '@/components/hr/HrDay';
import { EmptyState } from '@/components/ui';
import { anyDayIn, companyToday } from '@/lib/hr/clock';

/** One day of one person: `person` is the employee, `date` the day as YYYY-MM-DD. Anything that is no day is today. */
export default function HrDayScreen() {
  const { person, date } = useLocalSearchParams<{ person?: string; date?: string }>();
  const day = anyDayIn(date, companyToday());
  return (
    <HrAttendanceOnly>
      {person ? <HrDay key={`${person} ${day}`} employeeId={person} date={day} /> : <EmptyState icon="calendar-outline" message="This link does not name a person. Open the day from Attendance." />}
    </HrAttendanceOnly>
  );
}
