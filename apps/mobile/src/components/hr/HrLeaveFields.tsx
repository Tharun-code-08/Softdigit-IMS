import { ErrorState } from '@/components/ErrorState';
import { HrDateField } from '@/components/hr/HrFields';
import { SelectField } from '@/components/SelectField';
import type { useHrLeaveTypes } from '@/hooks/use-hr-setup';
import { getApiErrorMessage } from '@/lib/api-error';
import { companyToday } from '@/lib/hr/clock';
import { oneYearAfter, withFirstDay } from '@/lib/hr/leave-changes';
import { PARTS, RECORD_AS } from '@/lib/hr/leave-text';
import type { LeavePart, LeavePeriod, RecordAs } from '@/lib/hr/leave-types';

/** What the windows and pages about leave ask for. */

/** One of the leave types that are in use. */
export function HrLeaveTypeField({ types, value, onChange, error }: { types: ReturnType<typeof useHrLeaveTypes>; value: string; onChange: (typeId: string) => void; error?: string }) {
  if (types.isError && !types.data) return <ErrorState message={getApiErrorMessage(types.error, 'Could not load the list of leave types.')} onRetry={() => void types.refetch()} />;
  const offered = (types.data ?? []).filter(({ archived }) => !archived);
  return <SelectField label="Leave type" placeholder={types.data ? 'Choose one' : 'Loading…'} disabled={!types.data} value={value} onChange={onChange} options={offered.map(({ id, name }) => ({ value: id, label: name }))} error={error} />;
}

type PeriodProps = {
  period: LeavePeriod;
  /** The part of the day is asked for: only of a single day, and of a type that has half days. */
  hasHalves: boolean;
  /** The last day is one that is stored, also when it is the first one too. */
  keepsLast?: boolean;
  /** The first day that can be chosen. */
  min?: string;
  errors: Record<string, string>;
  onChange: (patch: Partial<LeavePeriod>) => void;
};
/** From one day to another. */
export function HrPeriodFields({ period: { from, to, part }, hasHalves, keepsLast = false, min, errors, onChange }: PeriodProps) {
  const max = oneYearAfter(companyToday());
  return (
    <>
      <HrDateField label="First day" value={from} min={min} max={max} onChange={(first) => onChange(withFirstDay({ from, to }, first, keepsLast))} error={errors.from} />
      <HrDateField label="Last day" value={to} min={from} max={max} onChange={(last) => onChange({ to: last })} error={errors.to} />
      {hasHalves ? <SelectField label="Which part" value={part} onChange={(next) => onChange({ part: next as LeavePart })} options={PARTS} error={errors.part} /> : null}
    </>
  );
}

/** Whether it counts at once, or goes to whoever decides. */
export const HrRecordAsField = ({ value, onChange }: { value: RecordAs; onChange: (as: RecordAs) => void }) => <SelectField label="What happens with it" value={value} onChange={(next) => onChange(next as RecordAs)} options={RECORD_AS} />;
