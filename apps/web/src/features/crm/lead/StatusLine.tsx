import { cn } from '@/lib/cn';
import type { LeadDetail, Setup, SetupStatus } from '../types';
import { whenText } from '../when';
import { PROGRAM_STATUSES, count } from '../words';

/**
 * The way of a lead: the statuses every lead goes through, in the company's order. One the company added (Nurturing)
 * shows once this lead had it, and a status that closes a lead only while the lead has it.
 */
export function wayOf(lead: LeadDetail, statuses: SetupStatus[]): SetupStatus[] {
  return statuses.filter((one) => one.key === lead.statusKey || (one.kind !== 'CLOSED' && ((one.active && PROGRAM_STATUSES.includes(one.key)) || Boolean(lead.steps[one.key]))));
}

export function StatusLine({ lead, setup }: { lead: LeadDetail; setup: Setup | undefined }) {
  const missing = lead.questions.filter((one) => one.needed && !one.answered).length;
  return (
    <ol aria-label="Status" className="flex gap-2 overflow-x-auto pb-1" tabIndex={0}>
      {wayOf(lead, setup?.document.statuses ?? []).map((status) => {
        const now = status.key === lead.statusKey;
        const at = lead.steps[status.key];
        const small = now ? whenText(lead.statusAt) : at ? whenText(at) : status.key === 'qualified' && missing > 0 ? `${count(missing, 'answer')} missing` : '';
        return (
          <li key={status.key} aria-current={now ? 'step' : undefined}
            className={cn('min-w-24 flex-1 border-t-[3px] pt-2 text-sm', now ? 'border-primary font-semibold' : at ? 'border-emerald-500' : 'border-border text-muted-foreground')}>
            {status.name}{at && !now ? <span className="sr-only"> (done)</span> : null}
            <span className="block text-xs font-normal text-muted-foreground">{small}</span>
          </li>
        );
      })}
    </ol>
  );
}
