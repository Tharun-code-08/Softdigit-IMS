import { Field } from '@/components/documents/detail-fields';
import { type Dimension, useDocumentDimensions } from '@/hooks/accounting/use-dimensions';
import { cn } from '@/lib/cn';

const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';

/** The dimensions a picker offers: those in use, plus any the value already names. */
const offered = (dimensions: Dimension[] | undefined, value: Record<string, string>) => (dimensions ?? []).filter((d) => d.isActive || value[d.id]);

/**
 * One picker per accounting dimension (slice 10.1b) for an invoice, credit note or bill, or nothing when the company has
 * none. `emptyLabel` names what no choice means (on a bill line: the bill's own value).
 */
export function DocumentDimensionFields({
  value,
  onChange,
  idPrefix,
  labelPrefix = '',
  emptyLabel = (d) => `No ${d.name}`,
  compact = false,
  className,
}: {
  value: Record<string, string>;
  onChange: (value: Record<string, string>) => void;
  idPrefix: string;
  /** Put before each picker's accessible name, e.g. "Line 2". */
  labelPrefix?: string;
  emptyLabel?: (d: Dimension) => string;
  /** Pickers without captions, small enough for a table row. */
  compact?: boolean;
  className?: string;
}) {
  const { data } = useDocumentDimensions();
  const dimensions = offered(data, value);
  if (!dimensions.length) return null;
  return (
    <div className={cn(compact ? 'grid gap-1 sm:grid-cols-2' : 'grid gap-3 sm:grid-cols-2 lg:grid-cols-3', className)} data-testid={`${idPrefix}-dimensions`}>
      {dimensions.map((d) => {
        const chosen = value[d.id] ?? '';
        const id = `${idPrefix}-dimension-${d.id}`;
        return (
          <label key={d.id} htmlFor={id} className="block space-y-1">
            {compact ? null : <span className="block text-sm font-medium">{d.name}</span>}
            <select
              id={id}
              aria-label={`${labelPrefix ? `${labelPrefix} ` : ''}${d.name}`}
              className={cn(selectClass, compact && 'h-8 text-xs')}
              value={chosen}
              onChange={(e) => onChange({ ...value, [d.id]: e.target.value })}
            >
              <option value="">{emptyLabel(d)}</option>
              {d.values
                .filter((v) => v.isActive || v.id === chosen)
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {compact ? `${d.name}: ` : ''}
                    {v.code} · {v.name}
                    {v.isActive ? '' : ' (not in use)'}
                  </option>
                ))}
            </select>
          </label>
        );
      })}
    </div>
  );
}

/** Whether a document names any dimension value. */
export const hasDimensions = (d: Record<string, string> | null | undefined) => Object.values(d ?? {}).some(Boolean);

/** A document's dimension values as labels ("Project: P-1 · Fit-out"), for those this user can see. */
function useDimensionTags(dimensions: Record<string, string> | null | undefined) {
  const { data } = useDocumentDimensions();
  return Object.entries(dimensions ?? {}).flatMap(([dimensionId, valueId]) => {
    const dimension = data?.find((d) => d.id === dimensionId);
    const value = dimension?.values.find((v) => v.id === valueId);
    return dimension && value ? [{ key: dimensionId, label: `${dimension.name}: ${value.code} · ${value.name}` }] : [];
  });
}

/** A document's dimension values as read-only tags, or nothing when it has none (or the user cannot read them). */
export function DimensionTags({ dimensions, className }: { dimensions: Record<string, string> | null | undefined; className?: string }) {
  const tags = useDimensionTags(dimensions);
  if (!tags.length) return null;
  return (
    <span className={cn('inline-flex flex-wrap gap-1', className)} data-testid="dimension-tags">
      {tags.map((t) => (
        <span key={t.key} className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
          {t.label}
        </span>
      ))}
    </span>
  );
}

/** A detail page's "Dimensions" field, only when there is a value to show. */
export function DimensionsField({ dimensions }: { dimensions: Record<string, string> | null | undefined }) {
  const tags = useDimensionTags(dimensions);
  if (!tags.length) return null;
  return (
    <Field label="Dimensions">
      <DimensionTags dimensions={dimensions} />
    </Field>
  );
}
