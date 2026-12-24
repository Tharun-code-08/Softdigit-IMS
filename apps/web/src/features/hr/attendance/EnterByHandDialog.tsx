import { useState } from 'react';
import type { EmployeeRef } from '@/hooks/use-employees';
import { EmployeePicker } from '../employees/EmployeePicker';
import { DateField, Field } from '../ui/fields';
import { dayIn } from './clock';
import { CorrectDialog } from './CorrectDialog';

/** Opened from the page, so the person and the day are chosen here. */
export function EnterByHandDialog({ person: start, date: startDate, today, onClose }: { person: EmployeeRef | null; date: string; today: string; onClose: () => void }) {
  const [person, setPerson] = useState(start);
  const [date, setDate] = useState(startDate);
  return (
    <CorrectDialog
      title="Enter attendance by hand"
      about="For one person and one day"
      kind="TIMES"
      days={person ? [{ employeeId: person.id, date }] : []}
      who={(error) => (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Employee" error={error}>
            {/* Also somebody who has left: their last days may still be corrected. */}
            {(control) => <EmployeePicker {...control} state="all" value={person} onChange={setPerson} />}
          </Field>
          <DateField label="Day" value={date} onChange={(day) => setDate(dayIn(day, today))} />
        </div>
      )}
      onClose={onClose}
    />
  );
}
