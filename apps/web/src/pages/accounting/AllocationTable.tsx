import { EmptyState } from '@/components/shared/empty-state';
import { onAmount } from '@/lib/amount-input';
import { Input } from '@/components/ui/input';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import type { OutstandingDocument } from '@/hooks/accounting/use-payment-entries';
import { cn } from '@/lib/cn';
import { localDateString } from '@/lib/local-date';
import { formatDate } from './format-date';

const cell = 'px-3 py-1.5 text-right tabular-nums';
/** Past due: its due date is before today. */
const overdue = (dueDate: string | null) => Boolean(dueDate && dueDate.slice(0, 10) < localDateString());

/** A party's open invoices or bills with an amount to allocate to each. */
export function AllocationTable({
  documents,
  amounts,
  onChange,
  disabled = false,
}: {
  documents: OutstandingDocument[];
  amounts: Record<string, string>;
  onChange: (documentId: string, value: string) => void;
  disabled?: boolean;
}) {
  if (documents.length === 0) {
    return <EmptyState compact className="rounded-xl border border-dashed border-border" title="Nothing open to allocate to." />;
  }
  const label = documents[0].documentType === 'INVOICE' ? 'Invoice' : 'Bill';
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card">
      <table className="w-full min-w-[32rem] text-sm" data-testid="allocation-table">
        <thead className="border-b border-border text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 text-left font-medium">{label}</th>
            <th className="px-3 py-2 text-left font-medium">Date</th>
            <th className="px-3 py-2 text-left font-medium">Due</th>
            <th className="px-3 py-2 text-right font-medium">Total</th>
            <th className="px-3 py-2 text-right font-medium">Open</th>
            <th className="w-36 px-3 py-2 text-right font-medium">Allocate</th>
          </tr>
        </thead>
        <tbody>
          {documents.map((doc) => {
            const value = amounts[doc.documentId] ?? '';
            const over = Number(value) > Number(doc.open);
            return (
              <tr key={doc.documentId} className="border-b border-border/60 last:border-0">
                <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs">{doc.documentNumber}</td>
                <td className="px-3 py-1.5">{formatDate(doc.date)}</td>
                <td className={cn('px-3 py-1.5', overdue(doc.dueDate) && 'font-medium text-destructive')}>{doc.dueDate ? formatDate(doc.dueDate) : '—'}</td>
                <td className={cell}>{formatAmount(doc.total)}</td>
                <td className={cell}>{formatAmount(doc.open)}</td>
                <td className="px-3 py-1">
                  <Input
                    aria-label={`Allocate to ${doc.documentNumber}`}
                    inputMode="decimal"
                    className="h-8 text-right tabular-nums"
                    value={value}
                    disabled={disabled}
                    aria-invalid={over || undefined}
                    onChange={onAmount((value) => onChange(doc.documentId, value))}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
