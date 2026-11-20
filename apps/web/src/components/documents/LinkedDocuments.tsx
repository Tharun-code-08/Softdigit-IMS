import { Link } from 'react-router-dom';
import { day, money } from '@/components/documents/detail-fields';

/** Documents raised from this one (apps plan S14): the order's invoices, the receipt's or order's bills. */
export type LinkedDocument = { id: string; number: string; to: string; date?: string | null; status?: string | null; amount?: string | number | null };

export function LinkedDocuments({ title, documents }: { title: string; documents: LinkedDocument[] }) {
  if (!documents.length) return null;
  return (
    <div className="rounded-lg border p-3 text-sm">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      <ul className="space-y-1" aria-label={title}>
        {documents.map((d) => (
          <li key={d.id} className="flex items-baseline justify-between gap-3">
            <span>
              <Link to={d.to} className="font-medium text-primary hover:underline">{d.number}</Link>
              <span className="ml-2 text-xs text-muted-foreground">
                {[d.date ? day(d.date) : null, d.status ? d.status.replace(/_/g, ' ').toLowerCase() : null].filter(Boolean).join(' · ')}
              </span>
            </span>
            {d.amount !== undefined && d.amount !== null ? <span className="tabular-nums">{money(d.amount)}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
