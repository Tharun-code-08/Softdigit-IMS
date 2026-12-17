import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Amount } from '@/components/shared/amount';
import { Button } from '@/components/ui/button';
import { useStocktake } from '@/hooks/use-stocktakes';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { fieldSize, fieldSurface } from '@/lib/field-styles';
import { countName, difference, REASONS, totals, type CountLine } from '@/lib/stocktake';

const PAGE = 20;

export type LineReason = { itemId: string; reason: string };

/** The reason per differing line, and how many are still missing. */
export function useCountDecision(countId: string | undefined) {
  const query = useStocktake(countId ?? '');
  const [given, setGiven] = useState<Record<string, string>>({});
  const differing = (query.data?.items ?? []).filter((line) => Boolean(difference(line)));
  const reasons: LineReason[] = differing.filter((l) => given[l.id]).map((l) => ({ itemId: l.id, reason: given[l.id]! }));
  return {
    query,
    differing,
    given,
    reasons,
    missing: differing.length - reasons.length,
    set: (itemId: string, reason: string) => setGiven((current) => ({ ...current, [itemId]: reason })),
    setRest: (reason: string) => setGiven((current) => ({ ...Object.fromEntries(differing.map((l) => [l.id, reason])), ...Object.fromEntries(Object.entries(current).filter(([, v]) => v)) })),
  };
}

/** A stock count inside the approval panel: what differs, what it is worth, and a link to the whole count. */
export function StockCountSection({ decision, canDecide }: { decision: ReturnType<typeof useCountDecision>; canDecide: boolean }) {
  const [shown, setShown] = useState(PAGE);
  const { query, differing, given } = decision;
  if (query.isError) return <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(query.error, 'The count could not be loaded')}</p>;
  const count = query.data;
  if (!count) return <p className="text-sm text-muted-foreground">Loading the count…</p>;
  const sum = totals(count.items);
  return (
    <section className="space-y-2 rounded-lg border p-3 text-sm" aria-label="Stock count">
      <p className="font-medium">
        {countName(count)} · {count.shop?.shopName}
      </p>
      <p className="text-muted-foreground">
        {sum.matched} matched · {sum.short} short (<Amount value={sum.shortValue} />) · {sum.over} over (<Amount value={sum.overValue} />)
      </p>
      {canDecide && differing.length > 1 ? (
        <select className={cn(fieldSurface, fieldSize, 'w-full')} aria-label="Reason for every line without one" value="" onChange={(e) => e.target.value && decision.setRest(e.target.value)}>
          <option value="">Reason for every line without one…</option>
          {REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
      ) : null}
      <ul className="divide-y">
        {differing.slice(0, shown).map((line) => (
          <Row key={line.id} line={line} canDecide={canDecide} reason={given[line.id] ?? ''} onReason={(reason) => decision.set(line.id, reason)} />
        ))}
      </ul>
      {differing.length > shown ? (
        <Button variant="ghost" size="sm" onClick={() => setShown((n) => n + 100)}>
          Show more ({differing.length - shown} left)
        </Button>
      ) : null}
      <Link className="inline-block font-medium text-primary underline" to={`/stocktakes/${count.id}`}>
        Open the full count
      </Link>
    </section>
  );
}

function Row({ line, canDecide, reason, onReason }: { line: CountLine; canDecide: boolean; reason: string; onReason: (reason: string) => void }) {
  const diff = difference(line)!;
  const name = line.product?.description ?? line.productId;
  return (
    <li className="space-y-1 py-2">
      <div className="flex justify-between gap-3">
        <span className="min-w-0 break-words">{name}</span>
        <span className={cn('shrink-0 whitespace-nowrap font-medium tabular-nums', diff < 0 ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400')}>
          {Number(line.expectedQty)} → {Number(line.countedQty)} ({diff > 0 ? `+${diff}` : diff})
        </span>
      </div>
      {canDecide ? (
        <select className={cn(fieldSurface, fieldSize, 'w-full')} aria-label={`Reason for ${name}`} value={reason} onChange={(e) => onReason(e.target.value)}>
          <option value="">Choose a reason…</option>
          {REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
      ) : null}
    </li>
  );
}
