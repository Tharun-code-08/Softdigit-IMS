import { Checkbox } from '../ui/fields';
import type { TaxMarks } from './pay-part-text';

/** How an earning counts for the taxes. */
export const TaxMarkFields = ({ value, onChange }: { value: TaxMarks; onChange: (value: TaxMarks) => void }) => (
  <>
    <Checkbox showLabel label="Counts for professional tax" checked={value.countsForPt} onChange={(countsForPt) => onChange({ ...value, countsForPt })} />
    <Checkbox showLabel label="Counts as taxable pay" checked={value.taxable} onChange={(taxable) => onChange({ ...value, taxable })} />
  </>
);
