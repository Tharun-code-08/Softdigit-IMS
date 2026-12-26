import { useState } from 'react';
import { useChangesWait } from '@/hooks/use-hr-settings';
import { useSalaryComponents, useUpdateSalaryComponent, type SalaryComponent, type SalaryWageGroup } from '@/hooks/use-payroll';
import { Note } from '../ui/basics';
import { Checkbox, SelectField } from '../ui/fields';
import { CHANGE_WORDS } from './change-words';
import { calcProblem, PartCalcFields, sentCalc } from './PartCalcFields';
import { kindOf, kindsOf, WAGE_GROUPS } from './pay-part-text';
import { SetupWindow, useSetupForm } from './setup/setup-window';

/** Says what a pay part is, and for an earning how it counts for PF and ESI and how it is typed. */
export function PartKindDialog({ part, onClose }: { part: SalaryComponent; onClose: () => void }) {
  const form = useSetupForm(useUpdateSalaryComponent(), onClose);
  const [chosen, setChosen] = useState(part.kind ?? (part.type === 'DEDUCTION' && part.isStatutory ? 'OLD_STATUTORY' : ''));
  const kind = kindOf(chosen);
  const [group, setGroup] = useState(part.wageGroup ?? undefined);
  const groups = kind?.groups ?? [];
  const parts = useSalaryComponents().data ?? [];
  const [before] = useState({ calc: part.calc ?? 'FIXED', percentOfId: part.percentOfId ?? '' });
  const [calc, setCalc] = useState(before);
  const changesWait = useChangesWait();
  const [reducedBefore] = useState(part.reducedForUnpaid ?? true);
  const [reducedForUnpaid, setReduced] = useState(reducedBefore);
  const isEarning = part.type === 'EARNING';
  const [onlyOwner] = useState(part.onlyOwner ?? false);
  // Only when it changes: a part that somebody has a percentage of already stays as it is.
  const hasNewCalc = calc.calc !== before.calc || (calc.calc === 'PERCENT' && calc.percentOfId !== before.percentOfId);

  function choose(value: string) {
    setChosen(value);
    setGroup(kindOf(value)?.groups[0]);
  }
  const submit = () => form.submit(
    { id: part.id, payload: { kind: kind?.value, ...(group && { wageGroup: group }), ...(hasNewCalc && sentCalc(calc)), ...(reducedForUnpaid !== reducedBefore && { reducedForUnpaid }) } },
    {
      done: 'Kind saved',
      fields: ['kind', ...(groups.length > 1 ? ['wageGroup'] : []), ...(isEarning ? ['calc'] : []), ...(calc.calc === 'PERCENT' ? ['percentOfId'] : [])],
      wrong: { ...(!kind && { kind: 'Choose a kind.' }), ...calcProblem(calc) },
    },
  );
  return (
    <SetupWindow title={`What ${part.name} is`} subtitle={`Code ${part.code}`} form={form} onClose={onClose} isReady={!onlyOwner || groups.length > 1} onSubmit={() => void submit()}>
      {onlyOwner && <Note icon="lock">{CHANGE_WORDS.onlyOwnerForAll}</Note>}
      {!onlyOwner && <SelectField
        label="Kind"
        placeholder="Choose a kind"
        value={chosen}
        onChange={choose}
        options={kindsOf(part.type)}
        helper={kind?.value === 'OLD_STATUTORY' ? 'It ends when the new payroll starts, which takes PF, ESI, taxes and advances by itself.' : undefined}
        error={form.problem.fields.kind}
      />}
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
      {isEarning && !onlyOwner && <PartCalcFields value={calc} onChange={setCalc} parts={parts} partId={part.id} errors={form.problem.fields} />}
      {hasNewCalc && changesWait && <Note icon="info">{CHANGE_WORDS.partEnds}</Note>}
      {isEarning && !onlyOwner && <Checkbox showLabel label="Reduced for unpaid days" checked={reducedForUnpaid} onChange={setReduced} />}
    </SetupWindow>
  );
}
