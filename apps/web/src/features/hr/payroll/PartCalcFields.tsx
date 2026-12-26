import type { SalaryComponent, SalaryPartCalc } from '@/hooks/use-payroll';
import { SelectField } from '../ui/fields';
import { PART_CALCS } from './pay-part-text';

export type PartCalc = { calc: SalaryPartCalc; percentOfId: string };
const CALCS = (Object.keys(PART_CALCS) as SalaryPartCalc[]).map((value) => ({ value, label: PART_CALCS[value] }));

/** What is sent: the other part goes only with a percentage. */
export const sentCalc = ({ calc, percentOfId }: PartCalc) => (calc === 'PERCENT' ? { calc, percentOfId } : { calc });
export const calcProblem = ({ calc, percentOfId }: PartCalc): { percentOfId?: string } => (calc === 'PERCENT' && !percentOfId ? { percentOfId: 'Choose the other part.' } : {});

type PartCalcFieldsProps = { value: PartCalc; onChange: (value: PartCalc) => void; parts: SalaryComponent[]; partId?: string; errors: { calc?: string; percentOfId?: string }; className?: string };

/** How an earning is typed for each person. The other part is an earning in use that is an amount itself. */
export function PartCalcFields({ value: { calc, percentOfId }, onChange, parts, partId, errors, className }: PartCalcFieldsProps) {
  const others = parts.filter((part) => part.id === percentOfId || (part.isActive && part.type === 'EARNING' && part.calc !== 'PERCENT' && part.id !== partId));
  return (
    <>
      <SelectField label="Typed as" value={calc} onChange={(next) => onChange({ calc: next as SalaryPartCalc, percentOfId })} options={CALCS} className={className} error={errors.calc} />
      {calc === 'PERCENT' && (
        <SelectField label="Percentage of" placeholder="Choose a part" value={percentOfId} onChange={(next) => onChange({ calc, percentOfId: next })} options={others.map(({ id, name }) => ({ value: id, label: name }))} className={className} error={errors.percentOfId} />
      )}
    </>
  );
}
