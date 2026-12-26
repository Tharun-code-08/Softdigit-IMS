import { useState } from 'react';
import { useSetTotals, type OpeningTotals, type PersonTotals } from '@/hooks/use-opening-totals';
import { formatMonth } from '../../data/dates';
import { TextField } from '../../ui/fields';
import { SetupWindow, useSetupForm } from '../setup/setup-window';
import { readTotals, typedOf } from './totals-form';

/** The opening totals of one person. `columns`: what the first month asks for, by the names they have in the file. */
export function TotalsDialog({ person: { employee, version: openedWith, totals }, firstMonth, columns, onClose }: { person: PersonTotals; firstMonth: string; columns: OpeningTotals['columns']; onClose: () => void }) {
  const form = useSetupForm(useSetTotals(employee.id), onClose);
  // As it was when the window opened: a refusal loads the list again behind it.
  const [version] = useState(openedWith);
  const [typed, setTyped] = useState(() => typedOf(totals));

  function submit() {
    const { amounts, wrong } = readTotals(typed, columns);
    return form.submit({ firstMonth, ...amounts, version }, { done: 'Opening totals saved', fields: columns.map(({ field }) => field), wrong });
  }
  return (
    <SetupWindow title="Opening totals" subtitle={`${employee.name}, before ${formatMonth(firstMonth)}`} form={form} onClose={onClose} onSubmit={() => void submit()}>
      {columns.map(({ field, name, about }) => (
        <TextField key={field} label={name} name={field} inputMode={field.startsWith('pt') ? undefined : 'decimal'} autoComplete="off" helper={about} value={typed[field]} onChange={(text) => setTyped({ ...typed, [field]: text })} error={form.problem.fields[field]} />
      ))}
    </SetupWindow>
  );
}
