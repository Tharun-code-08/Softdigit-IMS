import { useEffect, useRef } from 'react';
import { Input } from '@/components/ui/input';
import { useProductUnits } from '@/hooks/use-units';

const code = (value: string | null | undefined) => (value ?? '').trim().toUpperCase();
const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

/** One of `code` holds `factor` of the stock unit. */
export type UnitSize = { code: string; factor: number };
const NO_SIZES: readonly UnitSize[] = [];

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
  fourDecimals = false,
  sizes = NO_SIZES,
  onChange,
}: {
  productId: string;
  uom: string;
  quantity: number;
  rate: number;
  label: string;
  defaultFor?: 'purchase' | 'sales';
  /** Guest house template: rates and quantities keep four decimals (elsewhere two and three). */
  fourDecimals?: boolean;
  /** How many a unit held on the order, or on the receipt when it was saved: this counts, whatever the product's own unit holds by now. */
  sizes?: readonly UnitSize[];
  onChange: (uom: string, rate: number, factor: number) => void;
}) {
  const query = useProductUnits(productId || null);
  const rateDecimals = fourDecimals ? 4 : 2;
  const data = query.data && query.data.productId === productId ? query.data : null;
  const stock = data?.stockUnit ?? '';
  // The product's own other units, then the ones it converts to by itself (kg <-> g, l <-> ml).
  const own: UnitSize[] = [
    ...(data?.units ?? []).map((u) => ({ code: u.uom.code, factor: Number(u.factor) })),
    ...(data?.builtIn ?? []).map((u) => ({ code: code(u.code), factor: u.factor })),
  ];
  const sizeOf = (unit: string) => sizes.find((size) => code(size.code) === code(unit));
  const options = [
    ...own.map((unit) => ({ ...unit, factor: sizeOf(unit.code)?.factor ?? unit.factor })),
    ...sizes.filter((size) => code(size.code) !== stock && !own.some((unit) => unit.code === code(size.code))).map((size) => ({ ...size, code: code(size.code) })),
  ];
  const factorOf = (unit: string) => (code(unit) === stock ? 1 : options.find((u) => u.code === code(unit))?.factor ?? 1);

  // A product picked on this line starts in its purchase default unit (once, when its units arrive).
  const considered = useRef(productId);
  useEffect(() => {
    if (!data || considered.current === productId) return;
    considered.current = productId;
    const preferred = data.units.find((u) => (defaultFor === 'sales' ? u.isSalesDefault : u.isPurchaseDefault));
    if (!preferred || code(uom) !== stock) return;
    const each = sizes.find((size) => code(size.code) === code(preferred.uom.code))?.factor ?? Number(preferred.factor);
    onChange(preferred.uom.code, round(rate * each, rateDecimals), each);
  }, [data, productId, uom, rate, stock, onChange, defaultFor, rateDecimals, sizes]);

  if (!data || !options.length) {
    return <Input aria-label={label} className="h-9 min-w-14" readOnly value={uom} />;
  }
  const current = code(uom) === stock || options.some((u) => u.code === code(uom)) ? code(uom) : stock;
  const factor = factorOf(current);
  return (
    <div className="min-w-20 space-y-0.5">
      <select
        aria-label={label}
        className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
        value={current}
        onChange={(event) => {
          const next = event.target.value;
          onChange(next, round((rate / factor) * factorOf(next), rateDecimals), factorOf(next));
        }}
      >
        <option value={stock}>{stock}</option>
        {options.map((u) => (
          <option key={u.code} value={u.code}>
            {u.code}
          </option>
        ))}
      </select>
      {current !== stock && quantity > 0 ? (
        <p className="whitespace-nowrap text-[11px] text-muted-foreground tabular-nums" data-testid="line-stock-qty">
          = {round(quantity * factor, fourDecimals ? 4 : 3).toLocaleString('en-IN', { maximumFractionDigits: 4 })} {stock}
        </p>
      ) : null}
    </div>
  );
}
