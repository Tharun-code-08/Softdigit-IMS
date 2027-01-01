import { useState } from 'react';
import { HrDateField } from '@/components/hr/HrFields';
import { HrSheet } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { Button } from '@/components/ui';
import { companyToday } from '@/lib/hr/clock';
import type { historyKinds } from '@/lib/hr/history-filters';
import type { HrHistoryFilters } from '@/lib/hr/history-types';

type Shown = Pick<HrHistoryFilters, 'kind' | 'from' | 'to'>;

/** Which changes are shown: one kind, and the days from one to another. Nothing is asked before "Show" is pressed. */
export function HrHistoryFilterSheet({ filters, kinds, onShow, onClose }: { filters: Shown; kinds: ReturnType<typeof historyKinds>; onShow: (shown: Shown) => void; onClose: () => void }) {
  const [kind, setKind] = useState<string>(filters.kind ?? '');
  const [from, setFrom] = useState(filters.from ?? '');
  const [to, setTo] = useState(filters.to ?? '');
  const today = companyToday();
  // Days that stand the wrong way round can only come from a link.
  const isBackwards = from !== '' && to !== '' && from > to;

  function show(shown: Shown) {
    onShow(shown);
    onClose();
  }

  return (
    <HrSheet
      title="Filter the change history"
      onClose={onClose}
      footer={
        <>
          <Button label="Clear" variant="ghost" size="sm" fullWidth={false} accessibilityLabel="Clear the filter" onPress={() => show({})} />
          <Button label="Go back" variant="secondary" size="sm" fullWidth={false} onPress={onClose} />
          <Button label="Show" size="sm" fullWidth={false} disabled={isBackwards} onPress={() => show({ kind: kinds.find(({ value }) => value === kind)?.value, from: from || undefined, to: to || undefined })} />
        </>
      }
    >
      <SelectField label="Kind of change" value={kind} onChange={setKind} options={[{ value: '', label: 'All changes' }, ...kinds.map(({ value, label }) => ({ value, label }))]} />
      <HrDateField label="From" value={from} onChange={setFrom} max={to && to < today ? to : today} />
      <HrDateField label="To" value={to} onChange={setTo} min={from || undefined} max={today} error={isBackwards ? 'This day is before the first one.' : undefined} />
    </HrSheet>
  );
}
