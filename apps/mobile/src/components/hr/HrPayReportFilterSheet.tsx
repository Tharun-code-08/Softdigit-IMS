import { useState } from 'react';
import { HrYesNoField } from '@/components/hr/HrFields';
import { HrMonthChoice } from '@/components/hr/HrPayFields';
import { HrSheet } from '@/components/hr/HrSheet';
import { HrShopFilter } from '@/components/hr/HrShopField';
import { SelectField } from '@/components/SelectField';
import { Button } from '@/components/ui';
import { companyToday } from '@/lib/hr/clock';
import { payPeriodProblem, reportMonths, type PayPeriod } from '@/lib/hr/pay-report-text';
import type { Sort } from '@/lib/hr/sort-rows';

export type PayReportChoice = PayPeriod & { shop: string; sort: Sort };

/** The months, the shop and the order of a report about pay. Nothing is asked before "Show" is pressed. */
export function HrPayReportFilterSheet({ start, columns, onShow, onClose }: {
  start: PayReportChoice;
  /** What the list can be sorted by, the order of the server first. */
  columns: readonly { key: string; label: string }[];
  onShow: (choice: PayReportChoice) => void;
  onClose: () => void;
}) {
  const [choice, setChoice] = useState(start);
  const [months] = useState(() => reportMonths(companyToday(), start));
  const { from, to, shop, sort } = choice;
  const set = (more: Partial<PayReportChoice>) => setChoice((now) => ({ ...now, ...more }));
  const problem = payPeriodProblem(choice);
  function show() {
    onShow(choice);
    onClose();
  }
  return (
    <HrSheet
      title="Filter the report"
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" onPress={onClose} />
          <Button label="Show" size="sm" disabled={problem !== null} onPress={show} />
        </>
      }
    >
      <HrMonthChoice label="From" value={from} months={months} onChange={(month) => set({ from: month })} />
      <HrMonthChoice label="To" value={to} months={months} onChange={(month) => set({ to: month })} error={problem ?? undefined} />
      <HrShopFilter area="employees" value={shop} onChange={(next) => set({ shop: next })} />
      <SelectField label="Sort by" value={sort.by || columns[0].key} options={columns.map(({ key, label }) => ({ value: key, label }))} onChange={(by) => set({ sort: { ...sort, by } })} />
      <HrYesNoField label="The other way round" hint="Without this, names go from A to Z, months from the oldest on, and the largest number comes first." value={sort.isTurned} onChange={(isTurned) => set({ sort: { ...sort, isTurned } })} />
    </HrSheet>
  );
}
