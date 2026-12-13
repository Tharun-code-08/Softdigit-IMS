import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Check, ChevronDown, ChevronUp, Minus } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { cataloguePlan, type Catalogue } from '@/lib/plan-catalogue';

export type PlanCardLine = { label: string; included: boolean; lead?: boolean };

/** One plan on the sign-up plan step: name, price, the button, the three limits, then the few lines that set it apart. */
export function SignupPlanCard({ title, tagline, ribbon, featured, price, per, bill, action, actionNote, stats, lines }: {
  title: string;
  tagline?: string;
  ribbon?: string;
  /** The plan drawn forward: thicker border and a solid button. */
  featured?: boolean;
  price: string;
  per: string;
  bill: ReactNode;
  action: { label: string; onClick: () => void; disabled?: boolean };
  actionNote?: string;
  stats?: { value: string; label: string }[];
  lines: readonly PlanCardLine[];
}) {
  return (
    <article
      className={cn(
        'relative flex flex-col rounded-[16px] border bg-card px-[18px] pb-5 pt-[22px] sm:px-[26px] sm:pb-[26px] sm:pt-7',
        featured ? 'border-2 border-primary shadow-[0_18px_40px_-24px_rgba(21,59,111,0.45)]' : 'border-border',
      )}
    >
      {ribbon && <span className="absolute -top-[13px] left-6 rounded-full bg-primary px-3 py-1 text-xs font-bold text-primary-foreground">{ribbon}</span>}
      <h2 className="m-0 text-xl font-bold">{title}</h2>
      {tagline && <p className="mt-1 text-sm text-muted-foreground">{tagline}</p>}
      <p className="mt-4 flex flex-wrap items-baseline gap-x-1.5 sm:mt-[22px]">
        <span className="text-[38px] font-bold leading-none tabular-nums [letter-spacing:-0.035em] sm:text-[44px]">{price}</span>
        <span className="text-[15px] text-muted-foreground">{per}</span>
      </p>
      <p className="mt-2.5 text-[13px] text-muted-foreground min-[961px]:min-h-10">{bill}</p>
      <Button
        type="button"
        variant={featured ? 'default' : 'outline'}
        className={cn('mt-5 h-[50px] w-full rounded-[10px] text-[15px] font-bold', !featured && 'border-primary text-primary')}
        disabled={action.disabled}
        onClick={action.onClick}
      >
        {action.label}
      </Button>
      {actionNote && <p className="mt-2 text-center text-xs text-muted-foreground">{actionNote}</p>}
      {stats && (
        <ul className="mt-5 grid grid-cols-3 divide-x divide-border rounded-[12px] border border-border bg-muted/40 sm:mt-6">
          {stats.map((stat) => (
            <li key={stat.label} className="px-2 py-3 text-center">
              <b className="block text-lg font-bold tabular-nums">{stat.value}</b>
              <span className="block text-xs text-muted-foreground">{stat.label}</span>
            </li>
          ))}
        </ul>
      )}
      <ul className="mt-5 flex flex-col gap-3 text-sm">
        {lines.map((line) => (
          <li key={line.label} className={cn('flex items-start gap-2.5', !line.included && 'text-muted-foreground', line.lead && 'font-semibold')}>
            <Mark included={line.included} />
            <span>{line.label}</span>
          </li>
        ))}
      </ul>
    </article>
  );
}

function Mark({ included }: { included: boolean }) {
  const Icon = included ? Check : Minus;
  return (
    <span
      aria-hidden="true"
      className={cn(
        'mt-px inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full',
        included ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400' : 'bg-muted text-muted-foreground',
      )}
    >
      <Icon className="h-3 w-3" />
    </span>
  );
}

function Cell({ value }: { value: string }) {
  if (value !== 'yes' && value !== 'no') return <>{value}</>;
  return (
    <>
      <Mark included={value === 'yes'} />
      <span className="sr-only">{value === 'yes' ? 'Included' : 'Not included'}</span>
    </>
  );
}

/** "Compare everything": closed until asked for, then every difference in one table. */
export function PlanComparison({ catalogue }: { catalogue: Catalogue }) {
  const [open, setOpen] = useState(false);
  // An API older than this page sends no comparison; the cards stand on their own then.
  if (!catalogue.comparison?.length) return null;
  const names = (['TRIAL', 'PRO', 'PLUS'] as const).map((id) => (id === 'TRIAL' ? 'Free trial' : cataloguePlan(catalogue, id).name));
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <div className="mt-7">
      <div className="flex justify-center">
        <Button type="button" variant="ghost" className="min-h-11 gap-2 font-semibold text-primary" aria-expanded={open} aria-controls="plan-comparison" onClick={() => setOpen((now) => !now)}>
          Compare everything
          <Chevron className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      <div id="plan-comparison" hidden={!open}>
        {open && (
          <div className="mt-3 overflow-x-auto rounded-[12px] border border-border bg-card">
            <table className="w-full table-fixed break-words text-left text-xs sm:text-[13px]">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className="w-[37%] px-2.5 py-3 sm:w-[40%] sm:px-4"><span className="sr-only">Feature</span></th>
                  {names.map((name) => <th key={name} scope="col" className="px-1.5 py-3 align-bottom text-xs font-bold sm:px-4 sm:text-sm">{name}</th>)}
                </tr>
              </thead>
              <tbody>
                {catalogue.comparison.map((row) => (
                  <tr key={row.label} className="border-b border-border last:border-0">
                    <th scope="row" className="px-2.5 py-2.5 font-normal sm:px-4">{row.label}</th>
                    {row.values.map((value, i) => <td key={names[i]} className="px-1.5 py-2.5 sm:px-4"><Cell value={value} /></td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
