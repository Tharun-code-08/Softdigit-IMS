import { cn } from '@/lib/cn';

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

function rangeForPreset(preset: ReportsDatePreset): { from: string; to: string } {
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

export function ReportsDateRangeBar({
  preset,
  dateFrom,
  dateTo,
  onPresetChange,
  onCustomChange,
}: ReportsDateRangeBarProps) {
  const presets: Array<{ key: ReportsDatePreset; label: string }> = [
    { key: 'today', label: 'Today' },
    { key: '7d', label: '7 days' },
    { key: '30d', label: '30 days' },
    { key: '90d', label: '90 days' },
    { key: 'this-month', label: 'This month' },
    { key: 'last-month', label: 'Last month' },
    { key: 'custom', label: 'Custom' },
  ];

  const dateInput = 'h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground';
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-muted p-0.5" role="group" aria-label="Period">
        {presets.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-pressed={preset === item.key}
            onClick={() => {
              if (item.key === 'custom') {
                onPresetChange('custom', { from: dateFrom, to: dateTo });
                return;
              }
              onPresetChange(item.key, rangeForPreset(item.key));
            }}
            className={cn(
              'h-7 rounded-md px-2.5 text-xs font-medium transition',
              preset === item.key
                ? 'bg-card text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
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
    </div>
  );
}
