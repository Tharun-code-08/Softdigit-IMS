import { HrReasonField, HrTimeField } from '@/components/hr/HrFields';
import { HrFacts, HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import type { Day, HandResult } from '@/lib/hr/attendance-types';
import { RESULTS, withFirstHalf, type CorrectForm } from '@/lib/hr/correct-form';
import { leaveName } from '@/lib/hr/day-text';

type Props = {
  form: CorrectForm;
  /** Of the one day, when it is known: a half on leave has no result to choose, and the clocks start at the times of the shift. */
  known?: Pick<Day, 'leave' | 'shift'> | null;
  errors: Record<string, string>;
  onChange: (form: CorrectForm) => void;
};

/** What is typed to change days by hand: the times or the result, and why. */
export function HrCorrectFields({ form, known, errors, onChange }: Props) {
  const set = (patch: Partial<CorrectForm>) => onChange({ ...form, ...patch });
  const leave = known?.leave;
  return (
    <>
      {form.kind === 'TIMES' ? (
        <>
          <HrSheetText>Leave a time empty if it stays as it is. Breaks in the middle stay as the phone sent them, and are not worked time.</HrSheetText>
          <HrTimeField label="Check-in time" value={form.checkIn} start={known?.shift?.starts ?? '09:00'} onChange={(checkIn) => set({ checkIn })} error={errors.checkIn} />
          <HrTimeField label="Check-out time" value={form.checkOut} start={known?.shift?.ends ?? '18:00'} onChange={(checkOut) => set({ checkOut })} error={errors.checkOut} />
          <HrSheetText>A check-out time before the check-in is on the next day.</HrSheetText>
        </>
      ) : (
        <>
          <HrSheetText>The times stay as they are. The result does not settle a check-out time that is still open.</HrSheetText>
          {leave?.first ? (
            <HrFacts heading lines={['First half', leaveName(leave.first)]} />
          ) : (
            <SelectField label="First half" placeholder="Choose" options={RESULTS} value={form.first} onChange={(value) => onChange(withFirstHalf(form, value as HandResult, leave))} error={errors.first} />
          )}
          {leave?.second ? (
            <HrFacts heading lines={['Second half', leaveName(leave.second)]} />
          ) : (
            <SelectField label="Second half" placeholder="Choose" options={RESULTS} value={form.second} onChange={(value) => set({ second: value as HandResult })} error={errors.second} />
          )}
        </>
      )}
      <HrReasonField hint="Required. The person can read it, and it stands in the change history." value={form.reason} onChange={(reason) => set({ reason })} error={errors.reason} />
    </>
  );
}
