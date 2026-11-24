import { useEffect, useRef } from 'react';
import { Input } from '@/components/ui/input';
import { useProductUnits } from '@/hooks/use-units';

const code = (value: string | null | undefined) => (value ?? '').trim().toUpperCase();
const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

/**
 * B3.1b: a document line's unit. A product with other units (B3.1a) can be entered in any of them (the server
 * keeps the stock unit's quantity); switching unit rescales the rate, and a newly picked product starts in its
 * purchase default (its sales default on sales documents, B3.1c). A product with no other units shows its unit,
 * as before. `onChange` gets the unit, its rate and how many stock units it holds.
 */
export function LineUnitSelect({
  productId,
  uom,
  quantity,
  rate,
  label,
  defaultFor = 'purchase',
  onChange,
}: {
  productId: string;
  uom: string;
  quantity: number;
  rate: number;
  label: string;
  defaultFor?: 'purchase' | 'sales';
  onChange: (uom: string, rate: number, factor: number) => void;
}) {
  const query = useProductUnits(productId || null);
  const data = query.data && query.data.productId === productId ? query.data : null;
  const stock = data?.stockUnit ?? '';
  const factorOf = (unit: string) => (code(unit) === stock ? 1 : Number(data?.units.find((u) => u.uom.code === code(unit))?.factor ?? 1));

  // A product picked on this line starts in its purchase default unit (once, when its units arrive).
  const considered = useRef(productId);
  useEffect(() => {
    if (!data || considered.current === productId) return;
    considered.current = productId;
    const preferred = data.units.find((u) => (defaultFor === 'sales' ? u.isSalesDefault : u.isPurchaseDefault));
    if (preferred && code(uom) === stock) onChange(preferred.uom.code, round(rate * Number(preferred.factor), 2), Number(preferred.factor));
  }, [data, productId, uom, rate, stock, onChange, defaultFor]);

  if (!data || !data.units.length) {
    return <Input aria-label={label} className="h-8 min-w-14 text-xs bg-muted/50" readOnly value={uom} />;
  }
  const current = code(uom) === stock || data.units.some((u) => u.uom.code === code(uom)) ? code(uom) : stock;
  const factor = factorOf(current);
  return (
    <div className="min-w-20 space-y-0.5">
      <select
        aria-label={label}
        className="h-8 w-full rounded-md border border-input bg-background px-1.5 text-xs"
        value={current}
        onChange={(event) => {
          const next = event.target.value;
          onChange(next, round((rate / factor) * factorOf(next), 2), factorOf(next));
        }}
      >
        <option value={stock}>{stock}</option>
        {data.units.map((u) => (
          <option key={u.uomId} value={u.uom.code}>
            {u.uom.code}
          </option>
        ))}
      </select>
      {current !== stock && quantity > 0 ? (
        <p className="whitespace-nowrap text-[11px] text-muted-foreground tabular-nums" data-testid="line-stock-qty">
          = {round(quantity * factor, 3).toLocaleString('en-IN')} {stock}
        </p>
      ) : null}
    </div>
  );
}
