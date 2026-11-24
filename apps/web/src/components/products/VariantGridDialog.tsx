import { useMemo, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useProductVariants, variantLabel, type VariantRow } from '@/hooks/use-variants';

import type { VariantPick } from '@/lib/variant-lines';

export type { VariantPick };
type Axis = { id: string; name: string; values: { id: string; value: string; sortOrder: number }[] };

/** The attributes a template's variants vary by, each with its values in order (sort order, then name). */
export function variantAxes(variants: VariantRow[]): Axis[] {
  const axes = new Map<string, Axis>();
  for (const v of variants) {
    for (const x of v.variantValues) {
      const axis = axes.get(x.attribute.id) ?? { id: x.attribute.id, name: x.attribute.name, values: [] };
      if (!axis.values.some((value) => value.id === x.value.id)) axis.values.push({ id: x.value.id, value: x.value.value, sortOrder: x.value.sortOrder ?? 0 });
      axes.set(x.attribute.id, axis);
    }
  }
  return [...axes.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((axis) => ({ ...axis, values: axis.values.sort((a, b) => a.sortOrder - b.sortOrder || a.value.localeCompare(b.value, undefined, { numeric: true })) }));
}

const valueOf = (variant: VariantRow, attributeId: string) => variant.variantValues.find((x) => x.attribute.id === attributeId)?.value.id;

/**
 * B3.2b: pick a template's variants from a grid (one attribute down, another across; a list for three or
 * more), a quantity in each, with each variant's stock in the shop. Orders and the till add one line per
 * variant picked.
 */
type Props = {
  template: { id: string; productCode: string; description: string } | null;
  shopId?: string;
  onClose: () => void;
  onAdd: (picks: VariantPick[]) => void;
};

export function VariantGridDialog(props: Props) {
  // Mounted only while open: it loads the variants then, and starts with no quantities each time.
  return props.template ? <VariantGrid {...props} template={props.template} /> : null;
}

function VariantGrid({ template, shopId, onClose, onAdd }: Props & { template: NonNullable<Props['template']> }) {
  const query = useProductVariants(template.id, shopId);
  const variants = useMemo(() => query.data?.variants ?? [], [query.data]);
  const axes = useMemo(() => variantAxes(variants), [variants]);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const close = onClose;
  const picks = variants.map((variant) => ({ variant, quantity: Number(quantities[variant.id]) || 0 })).filter((p) => p.quantity > 0);
  const pieces = picks.reduce((n, p) => n + p.quantity, 0);

  const cell = (variant: VariantRow | undefined) =>
    variant ? (
      <div className="space-y-0.5">
        <Input
          aria-label={`Quantity of ${variantLabel(variant.variantValues)}`}
          type="number"
          inputMode="decimal"
          min="0"
          className="h-8 w-16 text-right text-xs tabular-nums"
          disabled={!variant.isActive}
          value={quantities[variant.id] ?? ''}
          onChange={(e) => setQuantities({ ...quantities, [variant.id]: e.target.value })}
        />
        <p className={`text-[11px] tabular-nums ${(variant.stock ?? 0) > 0 ? 'text-muted-foreground' : 'text-amber-700 dark:text-amber-400'}`}>
          {variant.isActive ? `${variant.stock ?? 0} in stock` : 'Inactive'}
        </p>
      </div>
    ) : (
      <span className="text-xs text-muted-foreground">—</span>
    );

  const [down, across] = axes;
  let body: ReactNode;
  if (!variants.length) {
    body = <p className="text-sm text-muted-foreground">{query.isLoading ? 'Loading variants…' : 'This product has no variants yet.'}</p>;
  } else if (axes.length <= 2) {
    // One attribute: a single row across. Two: the first down, the second across.
    const rows = axes.length === 2 ? down.values : [null];
    const columns = axes.length === 2 ? across.values : down.values;
    const columnAxis = axes.length === 2 ? across : down;
    const find = (rowId: string | null, columnId: string) =>
      variants.find((v) => valueOf(v, columnAxis.id) === columnId && (rowId === null || valueOf(v, down.id) === rowId));
    body = (
      <div className="overflow-x-auto">
        <table className="text-sm" data-testid="variant-grid">
          <thead>
            <tr>
              {axes.length === 2 ? <th className="px-2 py-1 text-left text-xs font-medium text-muted-foreground">{down.name} \ {across.name}</th> : null}
              {columns.map((c) => (
                <th key={c.id} className="px-2 py-1 text-left text-xs font-medium">
                  {c.value}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row?.id ?? 'only'}>
                {row ? <th className="px-2 py-1 text-left text-xs font-medium">{row.value}</th> : null}
                {columns.map((c) => (
                  <td key={c.id} className="px-2 py-1 align-top">
                    {cell(find(row?.id ?? null, c.id))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  } else {
    body = (
      <ul className="max-h-80 space-y-2 overflow-y-auto" data-testid="variant-grid">
        {variants.map((v) => (
          <li key={v.id} className="flex items-start justify-between gap-3">
            <span className="pt-1.5 text-sm">{variantLabel(v.variantValues)}</span>
            {cell(v)}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? null : close())}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{template.description}</DialogTitle>
          <DialogDescription>Enter how many of each variant to add.</DialogDescription>
        </DialogHeader>
        {body}
        <DialogFooter className="items-center gap-2 sm:justify-between">
          <p className="text-xs text-muted-foreground" role="status">
            {picks.length ? `${pieces} in ${picks.length} variant${picks.length === 1 ? '' : 's'}` : 'No quantities yet'}
          </p>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button
              disabled={!picks.length}
              onClick={() => {
                onAdd(picks);
                close();
              }}
            >
              Add
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
