import { useState } from 'react';
import { FilterChips } from '@/components/FilterChips';
import { HrDateField, HrYesNoField } from '@/components/hr/HrFields';
import { HrSheet } from '@/components/hr/HrSheet';
import { HrShopFilter } from '@/components/hr/HrShopField';
import { SelectField } from '@/components/SelectField';
import { Button } from '@/components/ui';
import { companyToday } from '@/lib/hr/clock';
import { isSamePeriod, periodProblem, QUICK, type Period } from '@/lib/hr/report-text';
import type { Sort } from '@/lib/hr/sort-rows';

export type ReportChoice = Period & { shop: string; sort: Sort };

/** The period, the shop and the order of a report. Nothing is asked before "Show" is pressed. */
export function HrReportFilterSheet({ start, area, columns, onShow, onClose }: {
  start: ReportChoice;
  /** Where the shops come from: those of attendance are closed to a company without it. */
  area: 'attendance' | 'employees';
  /** What the list can be sorted by, the order of the server first. */
  columns: readonly { key: string; label: string }[];
  onShow: (choice: ReportChoice) => void;
  onClose: () => void;
}) {
  const today = companyToday();
  const [choice, setChoice] = useState(start);
  const { from, to, shop, sort } = choice;
  const set = (more: Partial<ReportChoice>) => setChoice((now) => ({ ...now, ...more }));
  const problem = periodProblem(choice);
  const quick = QUICK.find(({ of }) => isSamePeriod(of(today), choice))?.value ?? '';
  return (
    <HrSheet
      title="Filter the report"
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" onPress={onClose} />
          <Button
            label="Show"
            size="sm"
            disabled={problem !== null}
            onPress={() => {
              onShow(choice);
              onClose();
            }}
          />
        </>
      }
    >
      <FilterChips value={quick} onChange={(next) => set(QUICK.find(({ value }) => value === next)?.of(today) ?? {})} options={QUICK.map(({ value, label }) => ({ value, label }))} />
      <HrDateField label="From" value={from} max={today} onChange={(day) => set({ from: day })} />
      <HrDateField label="To" value={to} max={today} onChange={(day) => set({ to: day })} error={problem ?? undefined} />
      <HrShopFilter area={area} value={shop} onChange={(next) => set({ shop: next })} />
      <SelectField label="Sort by" value={sort.by || columns[0].key} options={columns.map(({ key, label }) => ({ value: key, label }))} onChange={(by) => set({ sort: { ...sort, by } })} />
      <HrYesNoField label="The other way round" hint="Without this, names go from A to Z, days from the oldest on, and the largest number comes first." value={sort.isTurned} onChange={(isTurned) => set({ sort: { ...sort, isTurned } })} />
    </HrSheet>
  );
}
