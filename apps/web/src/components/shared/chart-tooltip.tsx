import type { ReactNode } from 'react';

type Entry = { name?: string | number; value?: number | string; color?: string; dataKey?: string | number };

type ChartTooltipProps = {
  active?: boolean;
  payload?: Entry[];
  label?: ReactNode;
  /** Format each value, e.g. formatMoney. */
  formatValue?: (value: number, name: string) => ReactNode;
  formatLabel?: (label: ReactNode) => ReactNode;
};

/** Recharts tooltip content in the theme's popover colours. Use as <Tooltip content={<ChartTooltip formatValue={formatMoney} />} />. */
export function ChartTooltip({ active, payload, label, formatValue, formatLabel }: ChartTooltipProps) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
      {label !== undefined && label !== '' ? <p className="mb-1 font-medium">{formatLabel ? formatLabel(label) : label}</p> : null}
      <ul className="space-y-0.5">
        {payload.map((entry, i) => (
          <li key={`${entry.dataKey ?? entry.name ?? i}`} className="flex items-center gap-2">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: entry.color }} aria-hidden="true" />
            <span className="text-muted-foreground">{entry.name}</span>
            <span className="ml-auto pl-3 font-medium tabular-nums">
              {formatValue && typeof entry.value === 'number' ? formatValue(entry.value, String(entry.name ?? '')) : entry.value}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Theme chart colours (index.css --chart-1..6), cycling past six. */
export const chartColor = (i: number) => `hsl(var(--chart-${(i % 6) + 1}))`;
export const CHART_COLORS = [1, 2, 3, 4, 5, 6].map((n) => `hsl(var(--chart-${n}))`);
