import type { EmployeeRef } from '@/hooks/use-employees';
import { Field } from '../ui/fields';
import { HrIcon } from '../ui/icons';
import { EmployeePicker, employeeLabel } from './EmployeePicker';

type PeopleFieldProps = {
  people: EmployeeRef[];
  onChange: (people: EmployeeRef[]) => void;
  error?: string;
  /** 'all' also offers people who have left. */
  state?: 'all' | 'active';
};

/** One person or many, chosen one after the other. */
export function PeopleField({ people, onChange, error, state }: PeopleFieldProps) {
  const add = (person: EmployeeRef | null) => { if (person && !people.some((one) => one.id === person.id)) onChange([...people, person]); };
  return (
    <>
      <Field label="People" helper="Search for one after the other." error={error}>
        {(control) => <EmployeePicker {...control} state={state} value={null} onChange={add} />}
      </Field>
      {people.length > 0 && (
        <ul aria-label="Chosen people" className="flex max-h-60 shrink-0 flex-wrap gap-2 overflow-y-auto">
          {people.map((person) => (
            <li key={person.id}>
              <button type="button" aria-label={`Take out ${employeeLabel(person)}`} onClick={() => onChange(people.filter((one) => one.id !== person.id))} className="hr-foot-strong inline-flex h-8 items-center gap-1.5 rounded-full bg-hr-accent-subtle px-3 text-hr-accent hover:bg-hr-accent-line">
                {employeeLabel(person)}<HrIcon name="close" size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
