import { useState } from 'react';
import { useUpdateSalaryComponent, type SalaryComponent, type SalaryWageGroup } from '@/hooks/use-payroll';
import { SelectField } from '../ui/fields';
import { kindOf, kindsOf, WAGE_GROUPS } from './pay-part-text';
import { SetupWindow, useSetupForm } from './setup/setup-window';

/** Says what a pay part is, and for an earning how it counts for PF and ESI. */
export function PartKindDialog({ part, onClose }: { part: SalaryComponent; onClose: () => void }) {
  const form = useSetupForm(useUpdateSalaryComponent(), onClose);
  const [chosen, setChosen] = useState(part.kind ?? (part.type === 'DEDUCTION' && part.isStatutory ? 'OLD_STATUTORY' : ''));
  const kind = kindOf(chosen);
  const [group, setGroup] = useState(part.wageGroup ?? undefined);
  const groups = kind?.groups ?? [];

  function choose(value: string) {
    setChosen(value);
    setGroup(kindOf(value)?.groups[0]);
  }
  const submit = () => form.submit(
    { id: part.id, payload: { kind: kind?.value, ...(group && { wageGroup: group }) } },
    { done: 'Kind saved', fields: groups.length > 1 ? ['kind', 'wageGroup'] : ['kind'], wrong: kind ? {} : { kind: 'Choose a kind.' } },
  );
  return (
    <SetupWindow title={`What ${part.name} is`} subtitle={`Code ${part.code}`} form={form} onClose={onClose} onSubmit={() => void submit()}>
      <SelectField
        label="Kind"
        placeholder="Choose a kind"
        value={chosen}
        onChange={choose}
        options={kindsOf(part.type)}
        helper={kind?.value === 'OLD_STATUTORY' ? 'It ends when the new payroll starts, which takes PF, ESI, taxes and advances by itself.' : undefined}
        error={form.problem.fields.kind}
      />
      {groups.length > 1 && (
        <SelectField
          label="Counts for PF and ESI"
          value={group ?? ''}
          onChange={(value) => setGroup(value as SalaryWageGroup)}
          options={groups.map((value) => ({ value, label: WAGE_GROUPS[value] }))}
          helper="Ask your accountant when you are not sure."
          error={form.problem.fields.wageGroup}
        />
      )}
      {groups.length === 1 && <p className="hr-body">{groups[0] === 'NEVER' ? 'It never counts for PF and ESI.' : 'It counts for PF and ESI in full.'}</p>}
    </SetupWindow>
  );
}
