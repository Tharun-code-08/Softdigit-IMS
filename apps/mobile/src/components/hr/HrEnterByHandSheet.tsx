import { useState } from 'react';
import { HrCorrectSheet } from '@/components/hr/HrCorrectSheet';
import { HrDateField } from '@/components/hr/HrFields';
import { HrPersonField } from '@/components/hr/HrPeople';
import type { HrSender } from '@/hooks/use-hr-answers';
import { companyToday } from '@/lib/hr/clock';
import type { PersonRef } from '@/lib/hr/people';

/** Times by hand for anybody on any day: opened from a list, so the person and the day are chosen here. `start`: the day of the list. `person`: who is chosen already. */
export function HrEnterByHandSheet({ start, person: startPerson = null, sender, onClose }: { start: string; person?: PersonRef | null; sender: HrSender; onClose: () => void }) {
  const [person, setPerson] = useState(startPerson);
  const [date, setDate] = useState(start);
  return (
    <HrCorrectSheet
      kind="TIMES"
      about="For one person and one day"
      day={person && { employeeId: person.id, date }}
      sendAs={`${person?.id ?? ''} ${date}`}
      sender={sender}
      onClose={onClose}
      who={(error) => (
        <>
          {/* Also somebody who has left: their last days may still be corrected. */}
          <HrPersonField label="Employee" state="all" value={person} onChange={setPerson} error={error} />
          <HrDateField label="Day" value={date} max={companyToday()} onChange={setDate} />
        </>
      )}
    />
  );
}
