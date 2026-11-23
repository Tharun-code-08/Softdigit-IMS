import type { PricedLine } from '@/hooks/use-pricing';
import type { Product } from '@/hooks/use-products';
import type { FreeOffer } from '@/lib/line-suggestions';

const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Under a line's rate (B2.1c-2): the suggested price, and when the rate was changed by hand, a way
 * back to it.
 */
export function SuggestedPrice({ suggestion, off, onUse, label }: { suggestion: PricedLine | undefined; off: boolean; onUse: () => void; label: string }) {
  if (!suggestion) return null;
  if (!off) {
    return suggestion.appliedRuleIds.length ? <p className="mt-0.5 text-[11px] text-emerald-700 dark:text-emerald-400">Offer applied</p> : null;
  }
  return (
    <p className="mt-0.5 text-[11px] leading-tight text-amber-700 dark:text-amber-400" title="Changed by hand">
      Suggested {money(suggestion.rate)} ·{' '}
      <button type="button" className="underline underline-offset-2" onClick={onUse} aria-label={`${label}: use the suggested price`}>
        Use
      </button>
    </p>
  );
}

/** Free units the lines earn (B2.1c-2), each with a button that adds the free line. */
export function FreeOffers({ offers, products, onAdd }: { offers: FreeOffer[]; products: Pick<Product, 'id' | 'productCode' | 'description'>[]; onAdd: (offer: FreeOffer) => void }) {
  if (!offers.length) return null;
  return (
    <div className="flex flex-wrap gap-2" data-testid="free-offers">
      {offers.map((o) => {
        const p = products.find((x) => x.id === o.productId);
        return (
          <button
            key={o.productId}
            type="button"
            className="rounded-md border border-emerald-300 bg-emerald-50 px-2 py-1 text-xs text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
            onClick={() => onAdd(o)}
          >
            Add {o.quantity} free {p ? p.productCode : 'unit'}
          </button>
        );
      })}
    </div>
  );
}
