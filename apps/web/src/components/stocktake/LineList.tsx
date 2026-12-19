import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import type { CountLine } from '@/lib/stocktake';

const PAGE = 50;

/** A count's lines, a page at a time: a full count has thousands, far too many to draw at once. */
export function LineList({ lines, empty, children }: { lines: CountLine[]; empty: string; children: (line: CountLine) => ReactNode }) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(lines.length / PAGE));
  const current = Math.min(page, pages - 1);
  if (!lines.length) return <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {lines.slice(current * PAGE, (current + 1) * PAGE).map((line) => (
          <li key={line.id} className="rounded-lg border bg-card p-3" data-testid="count-line">
            {children(line)}
          </li>
        ))}
      </ul>
      {pages > 1 ? (
        <div className="flex items-center justify-between gap-2 text-sm">
          <Button variant="outline" size="sm" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</Button>
          <span className="text-muted-foreground">{current * PAGE + 1}–{Math.min(lines.length, (current + 1) * PAGE)} of {lines.length}</span>
          <Button variant="outline" size="sm" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>Next</Button>
        </div>
      ) : null}
    </div>
  );
}

export function ProductName({ line }: { line: CountLine }) {
  return (
    <div className="min-w-0">
      <p className="break-words text-sm font-medium">{line.product?.description ?? line.productId}</p>
      <p className="break-all font-mono text-xs text-muted-foreground">{line.product?.productCode}</p>
    </div>
  );
}
