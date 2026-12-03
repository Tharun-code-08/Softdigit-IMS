import { useDocumentDimensions } from '@/hooks/accounting/use-dimensions';
import { cn } from '@/lib/cn';
import { selectClass } from './StatementTable';

/**
 * A dimension value to narrow a budget to (accounting roadmap 2, slice 10.1c), grouped by dimension, such as project
 * P-1: the budget then counts only the lines carrying it. Values not in use are offered only when `includeInactive`
 * (a report filter) or when already chosen. Nothing shows while the company has no dimensions.
 */
export function BudgetDimensionValueSelect({
  value,
  onChange,
  label,
  emptyLabel,
  includeInactive = false,
  disabled,
  className,
}: {
  value: string;
  onChange: (valueId: string) => void;
  label: string;
  emptyLabel: string;
  includeInactive?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const { data: dimensions = [] } = useDocumentDimensions();
  const groups = dimensions
    .map((d) => ({ ...d, values: d.values.filter((v) => v.id === value || includeInactive || (d.isActive && v.isActive)) }))
    .filter((d) => d.values.length > 0);
  if (!groups.length) return null;
  return (
    <label className="space-y-1 text-sm">
      <span className="block text-xs font-medium text-muted-foreground">{label}</span>
      <select aria-label={label} className={cn(selectClass, 'w-72 max-w-full', className)} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        <option value="">{emptyLabel}</option>
        {groups.map((d) => (
          <optgroup key={d.id} label={d.name}>
            {d.values.map((v) => (
              <option key={v.id} value={v.id}>
                {d.name} {v.code} · {v.name}
                {v.isActive && d.isActive ? '' : ' (not in use)'}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
