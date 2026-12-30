import { StatusBadge } from '@/components/StatusBadge';

/** Each tone takes the colour Inventory's badge gives the status named here. */
const COLOUR_OF = { success: 'POSTED', warning: 'PENDING', info: 'OPEN', neutral: 'CANCELLED', danger: 'DEACTIVATED' } as const;

export type StatusTone = keyof typeof COLOUR_OF;

type StatusPillProps = { tone: StatusTone; children: string; className?: string; 'data-testid'?: string };

/** Inventory's status badge, with Accounting's own words for a status. */
export function StatusPill({ tone, children, ...props }: StatusPillProps) {
  return <StatusBadge status={COLOUR_OF[tone]} label={children} {...props} />;
}
