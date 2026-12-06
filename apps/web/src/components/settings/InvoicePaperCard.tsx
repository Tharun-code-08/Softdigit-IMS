import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PaperIcon } from '@/components/shared/PaperSizeToggle';
import { PAPER_LABEL, useInvoicePaperSize, useSetInvoicePaperSize, type PaperSize } from '@/hooks/use-invoice-paper';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';

const OPTIONS: { paper: PaperSize; size: string; hint: string }[] = [
  { paper: 'HALF_A4', size: '210 × 148 mm', hint: 'Two bills from one A4 sheet. Tighter layout, made for counters and short bills; a long bill carries on to a second half sheet.' },
  { paper: 'A4', size: '210 × 297 mm', hint: 'The whole page, with room for long bills, e-invoice QR codes and export details.' },
];

/**
 * Settings: the paper every invoice PDF is laid out for (tax invoices and credit notes, downloaded or
 * emailed). Half A4 unless changed; a single download can still pick the other size.
 */
export function InvoicePaperCard() {
  const paper = useInvoicePaperSize();
  const save = useSetInvoicePaperSize();
  const change = (next: PaperSize) => {
    if (next === paper) return;
    save.mutate(next, {
      onSuccess: () => toast.success(`Invoices now print on ${PAPER_LABEL[next].toLowerCase()}`),
      onError: (err) => toast.error(getApiErrorMessage(err, 'Could not save the paper size')),
    });
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Invoice paper size</CardTitle>
        <p className="text-sm text-muted-foreground">Every invoice and credit note PDF, downloaded or emailed, is laid out to fit this paper.</p>
      </CardHeader>
      <CardContent>
        <div role="radiogroup" aria-label="Invoice paper size" className="grid gap-3 sm:grid-cols-2">
          {OPTIONS.map((option) => {
            const on = option.paper === paper;
            return (
              <button
                key={option.paper}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={save.isPending}
                onClick={() => change(option.paper)}
                className={cn(
                  'flex items-start gap-3 rounded-lg border p-3 text-left transition-colors',
                  on ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border hover:border-primary/50',
                )}
              >
                <PaperIcon paper={option.paper} className={cn('mt-0.5 h-10 w-7', on ? 'text-primary' : 'text-muted-foreground')} />
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium text-foreground">
                    {PAPER_LABEL[option.paper]} <span className="font-normal text-muted-foreground">· {option.size}</span>
                  </span>
                  <span className="block text-xs text-muted-foreground">{option.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
