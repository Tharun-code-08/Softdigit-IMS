import { ChoiceSelect } from '@/components/shared/choice-select';
import { useDocumentDimensions } from '@/hooks/accounting/use-dimensions';
import { cn } from '@/lib/cn';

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
      <ChoiceSelect
        aria-label={label}
        className={cn('w-72 max-w-full', className)}
        search="values"
        emptyLabel={emptyLabel}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        options={groups.flatMap((d) => d.values.map((v) => ({ value: v.id, label: `${d.name} ${v.code} · ${v.name}${v.isActive && d.isActive ? '' : ' (not in use)'}` })))}
      />
    </label>
  );
}
