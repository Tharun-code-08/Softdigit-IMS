import { type DimensionFilter, useDimensions } from '@/hooks/accounting/use-dimensions';
import { selectClass } from './StatementTable';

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
        <select aria-label="Dimension" className={selectClass} value={value.dimensionId} onChange={(e) => onChange({ dimensionId: e.target.value, dimensionValue: '' })}>
          <option value="">All lines</option>
          {dimensions.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
              {d.isActive ? '' : ' (not in use)'}
            </option>
          ))}
        </select>
      </label>
      {dimension ? (
        <label className="space-y-1 text-sm">
          <span className="text-xs font-medium text-muted-foreground">{dimension.name}</span>
          <select aria-label={`${dimension.name} value`} className={selectClass} value={value.dimensionValue} onChange={(e) => onChange({ ...value, dimensionValue: e.target.value })}>
            <option value="">Choose…</option>
            {dimension.values.map((v) => (
              <option key={v.id} value={v.id}>
                {v.code} · {v.name}
                {v.isActive ? '' : ' (not in use)'}
              </option>
            ))}
            <option value="none">No {dimension.name}</option>
          </select>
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
