import { useId, type ReactNode } from 'react';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/cn';
import type { TicketKind } from '../care/hooks';
import { useSetup } from '../hooks';
import type { Lead, Priority, Setup, StatusKind, Temperature } from '../types';
import { isOverdue, whenText } from '../when';
import { initials, PRIORITIES, statusName, temperatureName, TICKET_KINDS, toVerify } from '../words';

const TONE: Record<StatusKind, BadgeProps['variant']> = { NEW: 'info', WORKING: 'secondary', QUALIFIED: 'success', CONVERTED: 'success', CLOSED: 'outline' };

export function StatusPill({ setup, statusKey, kind, prefix = '' }: { setup: Setup | undefined; statusKey: string; kind?: StatusKind; prefix?: string }) {
  const known = kind ?? setup?.document.statuses.find((one) => one.key === statusKey)?.kind;
  return <Badge variant={statusKey === 'attempting' ? 'warning' : known ? TONE[known] : 'secondary'} className="whitespace-nowrap">{prefix}{statusName(setup, statusKey)}</Badge>;
}

const HEAT: Record<Temperature, BadgeProps['variant']> = { HOT: 'destructive', WARM: 'warning', COLD: 'outline' };
export const HeatPill = ({ temperature }: { temperature: Temperature }) => <Badge variant={HEAT[temperature]} className="whitespace-nowrap">{temperatureName(temperature)}</Badge>;

/** The AI's score of a lead and whether it is still to be checked by a call. Nothing for one it did not judge. */
export function AiPills({ lead }: { lead: Pick<Lead, 'temperature' | 'verify'> }) {
  // Switched off, nothing of it shows, also not what was judged before.
  const on = useSetup().data?.document.features.aiScore;
  if (!on || (!lead.temperature && !toVerify(lead.verify))) return null;
  return (
    <span className="flex flex-wrap gap-1.5">
      {lead.temperature ? <HeatPill temperature={lead.temperature} /> : null}
      {toVerify(lead.verify) ? <Badge variant="warning" className="whitespace-nowrap">Check by call</Badge> : null}
    </span>
  );
}

export function Avatar({ name, large }: { name: string; large?: boolean }) {
  return <span aria-hidden="true" className={cn('flex shrink-0 items-center justify-center rounded-full bg-accent font-semibold text-primary', large ? 'h-11 w-11 text-base' : 'h-8 w-8 text-xs')}>{initials(name)}</span>;
}

/** The next follow-up: red when its day is over. */
export function Due({ at }: { at: string | null }) {
  if (!at) return <span className="text-muted-foreground">Not planned</span>;
  const late = isOverdue(at);
  return <span className={cn('whitespace-nowrap', late && 'font-medium text-destructive')}>{whenText(at)}{late ? <span className="sr-only"> (overdue)</span> : null}</span>;
}

type ChipsProps<T extends string> = {
  label: string;
  /** Only for screen readers: the page says it already. */
  quiet?: boolean;
  options: readonly { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
  className?: string;
};

/** One of a few, as buttons in a row. */
export function Chips<T extends string>({ label, quiet, options, value, onChange, className }: ChipsProps<T>) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className={className}>
      <span id={id} className={quiet ? 'sr-only' : 'mb-2 block text-sm font-medium'}>{label}</span>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
            className={cn(
              'rounded-full border px-3.5 py-1.5 text-sm transition focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-10',
              option.value === value ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground hover:border-foreground/40',
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A card with a heading and, on its right, what can be done with it. */
export function Panel({ title, action, children, className }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <Card role="region" aria-labelledby={id} className={cn('min-w-0 p-4', className)}>
      <div className="mb-3 flex min-h-9 flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="text-sm font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </Card>
  );
}

/** Label and value, one under the other pair. Pairs without a value are left out unless `missing` says what to write. */
export function Facts({ rows }: { rows: { label: string; value: ReactNode; missing?: string }[] }) {
  return (
    <dl className="grid grid-cols-[minmax(6rem,auto)_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
      {rows.filter((row) => row.value || row.missing).map((row) => (
        <div key={row.label} className="contents">
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="wrap-anywhere">{row.value || <span className="text-muted-foreground">{row.missing}</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Something to know before going on; `warn` for what to be careful with. */
export function Notice({ title, children, warn }: { title?: string; children?: ReactNode; warn?: boolean }) {
  return (
    <div role="note" className={cn('rounded-lg border px-3 py-2.5 text-sm', warn ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200' : 'border-border bg-muted/60')}>
      {title ? <p className="font-semibold">{title}</p> : null}
      {children}
    </div>
  );
}

/** The kind and the priority of a ticket. */
export function KindAndPriority({ kind, priority, name, onChange }: { kind: TicketKind; priority: Priority; name: string; onChange: (next: { kind?: TicketKind; priority?: Priority }) => void }) {
  return (
    <>
      <ChoiceSelect className="w-full sm:w-44" aria-label={`Kind, ${name}`} value={kind} onValueChange={(next) => onChange({ kind: next as TicketKind })} options={TICKET_KINDS} />
      <ChoiceSelect className="w-full sm:w-36" aria-label={`Priority, ${name}`} value={priority} onValueChange={(next) => onChange({ priority: next as Priority })} options={PRIORITIES} />
    </>
  );
}
