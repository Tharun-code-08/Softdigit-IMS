import { cn } from '@/lib/cn';
import { formatAmountRegional } from '@/lib/format-money';

type AmountProps = {
  value: number | string | null | undefined;
  /** Show the currency symbol (default) or just the grouped number. */
  currency?: boolean;
  /** Mark negatives: in brackets and in the destructive colour, as statements do. */
  signed?: boolean;
  /** Render nothing for zero (ledger debit/credit columns). */
  blankZero?: boolean;
  className?: string;
};

/** A money amount in the workspace's regional format, with tabular figures so columns line up. */
export function Amount({ value, currency = true, signed = false, blankZero = false, className }: AmountProps) {
  const n = typeof value === 'number' ? value : Number(value ?? 0);
  if (!Number.isFinite(n) || (blankZero && n === 0)) return <span className={cn('tabular-nums', className)} />;
  const negative = n < 0;
  const text = formatAmountRegional(signed ? Math.abs(n) : n, { currency });
  return (
    <span className={cn('tabular-nums', signed && negative && 'text-destructive', className)}>
      {signed && negative ? (
        <>
          <span aria-hidden="true">({text})</span>
          <span className="sr-only">minus {text}</span>
        </>
      ) : (
        text
      )}
    </span>
  );
}

/** A right-aligned table cell for money. */
export function MoneyCell({ className, ...props }: AmountProps & { className?: string }) {
  return (
    <td className={cn('p-2 px-3 text-right align-middle whitespace-nowrap', className)}>
      <Amount {...props} />
    </td>
  );
}
