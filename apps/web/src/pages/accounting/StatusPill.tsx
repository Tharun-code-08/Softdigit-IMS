import type { ComponentProps } from 'react';
import { badgeVariants, type BadgeProps } from '@/components/ui/badge';
import { cn } from '@/lib/cn';

export type StatusTone = NonNullable<BadgeProps['variant']>;

/** The status label of Inventory's lists. A span, so that it can also stand in a sentence or a heading. */
export function StatusPill({ tone, className, ...props }: ComponentProps<'span'> & { tone: StatusTone }) {
  return <span className={cn(badgeVariants({ variant: tone }), 'whitespace-nowrap', className)} {...props} />;
}
