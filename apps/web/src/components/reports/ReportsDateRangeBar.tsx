import { cn } from '@/lib/cn';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export type ReportsDatePreset =
  | 'today'
  | '7d'
  | '30d'
  | '90d'
  | 'this-month'
  | 'last-month'
  | 'custom';

type ReportsDateRangeBarProps = {
  preset: ReportsDatePreset;
  dateFrom?: string;
  dateTo?: string;
  onPresetChange: (preset: ReportsDatePreset, range: { from?: string; to?: string }) => void;
  onCustomChange: (from?: string, to?: string) => void;
};

function formatDateInput(date: Date): string {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function rangeForPreset(preset: ReportsDatePreset): { from: string; to: string } {
  const today = new Date();
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const endOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (preset === 'today') {
    return { from: formatDateInput(startOfToday), to: formatDateInput(endOfToday) };
  }
  if (preset === '7d') {
    const from = new Date(startOfToday);
    from.setDate(from.getDate() - 6);
    return { from: formatDateInput(from), to: formatDateInput(endOfToday) };
  }
  if (preset === '30d' || preset === '90d') {
    const from = new Date(startOfToday);
    from.setDate(from.getDate() - (preset === '90d' ? 89 : 29));
    return { from: formatDateInput(from), to: formatDateInput(endOfToday) };
  }
  if (preset === 'this-month') {
    const from = new Date(today.getFullYear(), today.getMonth(), 1);
    return { from: formatDateInput(from), to: formatDateInput(endOfToday) };
  }
  const lastMonthStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const lastMonthEnd = new Date(today.getFullYear(), today.getMonth(), 0);
  return { from: formatDateInput(lastMonthStart), to: formatDateInput(lastMonthEnd) };
}

const PRESETS: Array<{ key: ReportsDatePreset; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
  { key: '90d', label: 'Last 90 days' },
  { key: 'this-month', label: 'This month' },
  { key: 'last-month', label: 'Last month' },
  { key: 'custom', label: 'Custom dates' },
];

/** The period of a report: one dropdown; the two dates show only for custom dates. */
export function ReportsDateRangeBar({
  preset,
  dateFrom,
  dateTo,
  onPresetChange,
  onCustomChange,
}: ReportsDateRangeBarProps) {
  const dateInput = 'h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground';
  return (
    <div className={cn('flex flex-wrap items-center gap-2 max-md:min-w-[45%] max-md:flex-1', preset === 'custom' && 'max-md:basis-full')}>
      <Select
        value={preset}
        onValueChange={(value) => {
          const next = value as ReportsDatePreset;
          if (next === 'custom') onPresetChange('custom', { from: dateFrom, to: dateTo });
          else onPresetChange(next, rangeForPreset(next));
        }}
      >
        <SelectTrigger className="h-9 w-[160px] max-md:w-full" aria-label="Period">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {PRESETS.map((item) => (
            <SelectItem key={item.key} value={item.key}>{item.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {preset === 'custom' && (
        <div className="flex items-center gap-1.5 text-sm text-muted-foreground max-md:w-full max-md:[&>input]:min-w-0 max-md:[&>input]:flex-1">
          <input
            type="date"
            aria-label="From date"
            className={dateInput}
            value={dateFrom ?? ''}
            max={dateTo || undefined}
            onChange={(e) => onCustomChange(e.target.value || undefined, dateTo)}
          />
          <span aria-hidden="true">to</span>
          <input
            type="date"
            aria-label="To date"
            className={dateInput}
            value={dateTo ?? ''}
            min={dateFrom || undefined}
            onChange={(e) => onCustomChange(dateFrom, e.target.value || undefined)}
          />
        </div>
      )}
    </div>
  );
}
