import { ChoiceSelect } from '@/components/shared/choice-select';
import { type DimensionFilter, useDimensions } from '@/hooks/accounting/use-dimensions';

/**
 * Report filter by an accounting dimension: pick a dimension, then one of its values or "No <dimension>". Shows
 * nothing until the company has dimensions. Inactive dimensions and values stay listed, since past postings use them.
 */
export function DimensionFilterFields({ value, onChange }: { value: DimensionFilter; onChange: (next: DimensionFilter) => void }) {
  const { data: dimensions } = useDimensions();
  if (!dimensions?.length) return null;
  const dimension = dimensions.find((d) => d.id === value.dimensionId);
  return (
    <>
      <label className="space-y-1 text-sm">
        <span className="text-xs font-medium text-muted-foreground">Dimension</span>
        <ChoiceSelect
          aria-label="Dimension"
          className="w-48"
          emptyLabel="All lines"
          value={value.dimensionId}
          onValueChange={(dimensionId) => onChange({ dimensionId, dimensionValue: '' })}
          options={dimensions.map((d) => ({ value: d.id, label: `${d.name}${d.isActive ? '' : ' (not in use)'}` }))}
        />
      </label>
      {dimension ? (
        <label className="space-y-1 text-sm">
          <span className="text-xs font-medium text-muted-foreground">{dimension.name}</span>
          <ChoiceSelect
            aria-label={`${dimension.name} value`}
            className="w-56"
            emptyLabel="Choose…"
            value={value.dimensionValue}
            onValueChange={(dimensionValue) => onChange({ ...value, dimensionValue })}
            options={[
              ...dimension.values.map((v) => ({ value: v.id, label: `${v.code} · ${v.name}${v.isActive ? '' : ' (not in use)'}` })),
              { value: 'none', label: `No ${dimension.name}` },
            ]}
          />
        </label>
      ) : null}
    </>
  );
}

/** The line under a filtered report saying what it counts. */
export function DimensionFilterNote({ applied, unbalancedNote = false }: { applied: { name: string; valueLabel: string } | null | undefined; unbalancedNote?: boolean }) {
  if (!applied) return null;
  return (
    <p className="mb-3 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground" data-testid="dimension-filter-note">
      Only lines with {applied.name}: <span className="font-medium text-foreground">{applied.valueLabel}</span>.
      {unbalancedNote ? ' Debits and credits need not match: the other side of an entry often has no value.' : ''}
    </p>
  );
}
