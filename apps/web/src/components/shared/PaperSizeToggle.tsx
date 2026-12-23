import { cn } from '@/lib/cn';
import { PAPER_LABEL, type PaperSize } from '@/hooks/use-invoice-paper';

const SIZES: PaperSize[] = ['HALF_A4', 'A4'];

/** A small page drawing: the whole A4 sheet, with the half an invoice uses filled in. */
export function PaperIcon({ paper, className }: { paper: PaperSize; className?: string }) {
  return (
    <svg viewBox="0 0 14 20" className={cn('h-4 w-3 shrink-0', className)} aria-hidden="true">
      <rect x="0.75" y="0.75" width="12.5" height="18.5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <rect x="2" y="2" width="10" height={paper === 'A4' ? 16 : 7.5} rx="0.5" fill="currentColor" opacity="0.35" />
    </svg>
  );
}

/** Two-way switch between half A4 and full A4. */
export function PaperSizeToggle({ value, onChange, label = 'Paper size', className }: { value: PaperSize; onChange: (paper: PaperSize) => void; label?: string; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('m-compact inline-flex h-9 items-center rounded-md max-md:h-10 max-md:w-full border border-input bg-background p-0.5', className)}>
      {SIZES.map((paper) => (
        <button
          key={paper}
          type="button"
          role="radio"
          aria-checked={value === paper}
          onClick={() => onChange(paper)}
          className={cn(
            'inline-flex h-full items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors max-md:min-w-0 max-md:flex-1 max-md:justify-center max-md:whitespace-nowrap max-md:px-1',
            value === paper ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <PaperIcon paper={paper} />
          {PAPER_LABEL[paper]}
        </button>
      ))}
    </div>
  );
}
