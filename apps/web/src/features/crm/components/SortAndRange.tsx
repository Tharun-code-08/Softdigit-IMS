import { useEffect, useState } from 'react';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Input } from '@/components/ui/input';
import type { LeadFilters, Setup } from '../types';

type Ranged = { key: string; label: string; date: boolean };

/** What the list can be sorted and narrowed by. A field hidden from the person is not offered; the server refuses it too. */
export function rangedFields(setup: Setup | undefined): Ranged[] {
  const own = (setup?.document.fields ?? []).filter((one) => one.active && ['number', 'money', 'date', 'calculated'].includes(one.type));
  return [
    ...(setup?.hiddenFields?.includes('budget') ? [] : [{ key: 'budget', label: 'Budget', date: false }]),
    { key: 'needed_by', label: 'Needed by', date: true },
    { key: 'created', label: 'Added on', date: true },
    ...own.map((one) => ({ key: one.key, label: one.label, date: one.type === 'date' })),
  ];
}

export function SortAndRange({ setup, filters, sortable, onChange }: { setup: Setup | undefined; filters: LeadFilters; sortable: boolean; onChange: (part: LeadFilters) => void }) {
  const fields = rangedFields(setup);
  const chosen = fields.find((one) => one.key === filters.by);
  const orders = fields.flatMap(({ key, label, date }) => [
    { value: `${key}:asc`, label: `${label}: ${date ? 'earliest first' : 'low to high'}` },
    { value: `${key}:desc`, label: `${label}: ${date ? 'latest first' : 'high to low'}` },
  ]);
  return (
    <div className="flex flex-wrap items-center gap-3">
      {sortable ? (
        <ChoiceSelect aria-label="Sort by" className="w-56" value={filters.sort ? `${filters.sort}:${filters.order ?? 'desc'}` : ''} emptyLabel="Newest first" options={orders}
          onValueChange={(value) => { const [sort, order] = value.split(':'); onChange({ sort: sort || undefined, order: order as LeadFilters['order'] }); }} />
      ) : null}
      <ChoiceSelect aria-label="Range of" className="w-44" value={chosen?.key ?? ''} emptyLabel="No range" options={fields.map((one) => ({ value: one.key, label: one.label }))}
        onValueChange={(value) => onChange({ by: value || undefined, min: undefined, max: undefined })} />
      {chosen ? (
        <>
          <End label="From" date={chosen.date} value={filters.min} onChange={(min) => onChange({ min })} />
          <End label="To" date={chosen.date} value={filters.max} onChange={(max) => onChange({ max })} />
        </>
      ) : null}
    </div>
  );
}

/** One end of a range. It is sent when the typing is over, so the list is not asked for at every digit. */
function End({ label, date, value, onChange }: { label: string; date: boolean; value: string | undefined; onChange: (value: string | undefined) => void }) {
  const [text, setText] = useState(value ?? '');
  useEffect(() => setText(value ?? ''), [value]);
  const send = () => {
    if (text !== (value ?? '')) onChange(text || undefined);
  };
  return <Input aria-label={label} placeholder={label} className="w-36" type={date ? 'date' : 'number'} value={text} onChange={(e) => setText(e.target.value)} onBlur={send} onKeyDown={(e) => { if (e.key === 'Enter') send(); }} />;
}
