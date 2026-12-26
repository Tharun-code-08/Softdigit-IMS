import { useRef } from 'react';
import type { LeaveType } from '@/hooks/use-leave';
import type { LeavePart } from '@/hooks/use-leave-requests';
import { ChoiceCards, DateField } from '../ui/fields';
import { PARTS, rulesOn } from './leave-text';

export type Period = { from: string; to: string; part: LeavePart };

/** Only a single day can be half, and only of a type that has half days on it. */
export const mayBeHalf = ({ from, to }: Period, type: LeaveType | undefined) => from === to && type !== undefined && rulesOn(type, from).halfDays;

/** `hasHalves`: whether to ask for the part of the day. */
export function PeriodFields({ period: { from, to, part }, hasHalves, errors, onChange }: { period: Period; hasHalves: boolean; errors: Record<string, string>; onChange: (patch: Partial<Period>) => void }) {
  // The last day that somebody chose. The box reports another first day after each key, and those between must not move it for good.
  const chosen = useRef(from === to ? null : to);
  const lastFor = (day: string) => (chosen.current && chosen.current >= day ? chosen.current : day);
  return (
    <>
      <div className="grid grid-cols-2 gap-4">
        <DateField label="First day" value={from} onChange={(day) => onChange({ from: day, to: lastFor(day) })} error={errors.from} />
        <DateField label="Last day" value={to} onChange={(day) => { chosen.current = day; onChange({ to: day }); }} error={errors.to} />
      </div>
      {hasHalves && <ChoiceCards legend="Which part" quietLegend value={part} onChange={(next) => onChange({ part: next })} choices={PARTS.map(({ value, label }) => ({ value, title: label }))} />}
      {errors.part && <p role="alert" className="hr-foot text-hr-danger">{errors.part}</p>}
    </>
  );
}
