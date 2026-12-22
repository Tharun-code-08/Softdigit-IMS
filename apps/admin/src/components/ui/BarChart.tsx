import clsx from 'clsx';

export type Bar = {
  key: string;
  /** Shown on hover. */
  title: string;
  /** One number per series, bottom of the bar first. */
  values: number[];
};

/**
 * Small stacked bars, scaled to the tallest. Give `label` to make it an image with a text alternative; without one it
 * is decorative and the page must give the same figures in text.
 */
export function BarChart({ bars, colours, label, height = 'h-32', barClassName }: { bars: Bar[]; colours: string[]; label?: string; height?: string; barClassName?: string }) {
  const total = (bar: Bar) => bar.values.reduce((sum, value) => sum + value, 0);
  const max = Math.max(1, ...bars.map(total));
  return (
    <div {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })} className={clsx('flex items-end gap-px', height)}>
      {bars.map((bar) => (
        // h-full: the bar's height is a share of the chart's, which a content-high column cannot give.
        <div key={bar.key} title={bar.title} className={clsx('flex h-full min-w-0 flex-col justify-end', barClassName ?? 'flex-1')}>
          <div data-bar className="flex flex-col-reverse overflow-hidden rounded-t" style={{ height: `${(total(bar) / max) * 100}%`, minHeight: total(bar) ? 2 : 0 }}>
            {bar.values.map((value, index) => (
              <div key={index} className={colours[index]} style={{ flexGrow: value, minHeight: value ? 1 : 0 }} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
