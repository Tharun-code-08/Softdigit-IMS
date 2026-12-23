import { cn } from '@/lib/cn';
import { minutesOf } from '../data/dates';
import { HrIcon } from './icons';

export type Bar = { label: string; value: number; now?: boolean };

const PLOT = 96;

export function BarChart({ bars, max, maxLabel }: { bars: Bar[]; max: number; maxLabel: string }) {
  return (
    <figure className="mt-3">
      <figcaption className="sr-only">{bars.map((bar) => `${bar.label}: ${bar.value}`).join(', ')}</figcaption>
      <div aria-hidden="true">
        <div className="flex items-center gap-2">
          <span className="hr-caption text-hr-muted">{maxLabel}</span>
          <span className="flex-1 border-t border-dashed border-hr-line-strong" />
        </div>
        <div className="flex h-[126px] items-end gap-2 border-b border-hr-pressed pb-2">
          {bars.map((bar) => (
            <div key={bar.label} className="group flex flex-1 flex-col items-center gap-1" title={`${bar.label}: ${bar.value} of ${max}`}>
              <span className={cn('hr-caption-strong', !bar.now && 'opacity-0 group-hover:opacity-100')}>{bar.value}</span>
              <span className={cn('w-5 rounded-t', bar.value ? 'bg-hr-accent' : 'bg-hr-pressed')} style={{ height: Math.max(2, (bar.value / max) * PLOT) }} />
            </div>
          ))}
        </div>
        <div className="mt-2 flex gap-2">
          {bars.map((bar) => <span key={bar.label} className={cn('flex-1 text-center', bar.now ? 'hr-caption-strong' : 'hr-caption text-hr-muted')}>{bar.label}</span>)}
        </div>
      </div>
    </figure>
  );
}

/** The shift as a line, with where the person checked in and where the day is now (or ended). */
export function DayLine({ start, end, from, to, toLabel }: { start: string; end: string; from: string; to: string; toLabel: string }) {
  const [a, b] = [minutesOf(start), minutesOf(end)];
  const at = (time: string) => `${Math.min(100, Math.max(0, ((minutesOf(time) - a) / (b - a)) * 100))}%`;
  const marker = 'absolute top-[21px] size-[18px] -translate-x-1/2 rounded-full border-[3px]';
  return (
    <div className="hr-caption-strong relative h-[58px]" role="img" aria-label={`Shift ${start} to ${end}. In ${from}. ${toLabel} ${to}.`}>
      <div className="absolute inset-x-[9px] inset-y-0">
        <span className="absolute inset-x-[-9px] top-[26px] h-2 rounded bg-hr-pressed" />
        <span className="absolute top-[26px] h-2 rounded bg-hr-accent" style={{ left: at(from), right: `calc(100% - ${at(to)})` }} />
        <span className={cn(marker, 'border-white bg-hr-accent')} style={{ left: at(from) }} />
        <span className={cn(marker, 'border-hr-accent bg-white')} style={{ left: at(to) }} />
      </div>
      <span className="absolute left-0 top-0">In {from}</span>
      <span className="absolute top-0 -translate-x-1/2 whitespace-nowrap" style={{ left: `max(110px, min(${at(to)}, calc(100% - 40px)))` }}>{toLabel} {to}</span>
      <span className="absolute bottom-0 left-0 text-hr-muted">{start}</span>
      <span className="absolute bottom-0 right-0 text-hr-muted">{end}</span>
    </div>
  );
}

const STEPS = ['Start', 'Build payslips', 'Review', 'Approve', 'Pay'];

export function Stepper({ step }: { step: 2 | 3 | 5 }) {
  return (
    <ol aria-label="Steps of a payroll run" className="flex items-center gap-3 overflow-x-auto rounded-hr-card border border-hr-line bg-hr-surface p-4">
      {STEPS.map((label, index) => {
        const n = index + 1;
        const done = n < step;
        const now = n === step;
        return (
          <li key={label} aria-current={now ? 'step' : undefined} className="flex shrink-0 items-center gap-3">
            {index > 0 && <span className={cn('h-0.5 w-10', n <= step ? 'bg-hr-success' : 'bg-hr-pressed')} />}
            <span className="flex items-center gap-2">
              <span className={cn('hr-caption-strong flex size-7 items-center justify-center rounded-full', done ? 'bg-hr-success-bg text-hr-success' : now ? 'bg-hr-accent text-white' : 'bg-hr-subtle text-hr-muted')}>
                {done ? <HrIcon name="check" size={16} aria-label="Done" /> : n}
              </span>
              <span className={cn('whitespace-nowrap', now ? 'hr-sub-strong' : 'hr-sub', !done && !now && 'text-hr-muted')}>{label}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Stands in for the selfie until the server sends one. */
export function SelfieFrame({ name, className }: { name: string; className?: string }) {
  return (
    <svg viewBox="0 0 104 132" preserveAspectRatio="xMidYMid slice" role="img" aria-label={`Selfie of ${name}`} className={cn('rounded-hr-control bg-hr-line-strong fill-hr-control', className)}>
      <ellipse cx={51.5} cy={55} rx={18.5} ry={23} />
      <ellipse cx={52} cy={126} rx={48} ry={43} />
    </svg>
  );
}
