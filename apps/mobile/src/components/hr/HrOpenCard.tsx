import type { ComponentProps } from 'react';
import { OpenCard } from '@/components/kit/OpenCard';
import { statusOf, type StatusName } from '@/lib/hr/status-words';

/** The row of the kit that opens its page, with the words of HR for how something stands. */
export function HrOpenCard({ statuses = [], ...rest }: Omit<ComponentProps<typeof OpenCard>, 'statuses'> & { statuses?: readonly StatusName[] }) {
  return <OpenCard {...rest} statuses={statuses.map(statusOf)} />;
}
