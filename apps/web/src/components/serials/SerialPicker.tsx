import { useEffect, useState } from 'react';
import { Textarea } from '@/components/ui/textarea';
import { splitSerials, useSerialNumbers } from '@/hooks/use-serial-numbers';
import { cn } from '@/lib/cn';

/**
 * B3.7b: the serials a sale line takes (serials module): typed one per line, or picked from the serials in stock at
 * the shop. Shows how many are chosen against the quantity.
 */
export function SerialPicker({
  productId,
  shopId,
  quantity,
  value,
  onChange,
  label,
  className,
  showStock = true,
}: {
  productId: string;
  shopId: string;
  quantity: number;
  value: string[];
  onChange: (serials: string[]) => void;
  label: string;
  className?: string;
  /** False for serials that are new here (found in a count): no in-stock chips. */
  showStock?: boolean;
}) {
  const inStock = useSerialNumbers({ productId, shopId, status: 'IN_STOCK' }, showStock && Boolean(productId && shopId)).data ?? [];
  // The box keeps what is typed (a new line, a scanner's Enter) and reports the serials it holds; a change from
  // outside (a chip, a reload) rewrites it.
  const [text, setText] = useState(() => value.join('\n'));
  const key = value.join('\n');
  useEffect(() => {
    setText((current) => (splitSerials(current).join('\n') === key ? current : key));
  }, [key]);
  const chosen = new Set(value.map((s) => s.toUpperCase()));
  const toggle = (serial: string) => onChange(chosen.has(serial.toUpperCase()) ? value.filter((s) => s.toUpperCase() !== serial.toUpperCase()) : [...value, serial]);
  const count = value.length;
  return (
    <div className={cn('space-y-1', className)} data-testid="serial-picker">
      <Textarea
        aria-label={label}
        className="min-h-14 text-xs"
        placeholder="One serial per unit, a line each"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(splitSerials(e.target.value));
        }}
      />
      <p className={cn('text-[11px]', count === quantity ? 'text-muted-foreground' : 'text-amber-700 dark:text-amber-400')}>
        {count} of {quantity} chosen
      </p>
      {!showStock ? null : inStock.length ? (
        <div className="flex flex-wrap gap-1" aria-label={`In stock for ${label}`}>
          {inStock.length > 30 ? <span className="w-full text-[11px] text-muted-foreground">{inStock.length} in stock here: the latest 30 are shown, type or scan any other.</span> : null}
          {inStock.slice(0, 30).map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={chosen.has(s.serial.toUpperCase())}
              className={cn('rounded border px-1.5 py-0.5 font-mono text-[11px]', chosen.has(s.serial.toUpperCase()) ? 'border-primary bg-primary/10 text-primary' : 'border-input hover:bg-accent')}
              onClick={() => toggle(s.serial)}
            >
              {s.serial}
            </button>
          ))}
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground">No serials of this product are in stock here.</p>
      )}
    </div>
  );
}
