import type { ReactNode } from 'react';
import { Fold } from '@/components/kit/Fold';
import { statusOf, type StatusName } from '@/lib/hr/status-words';

/** The card of the kit that opens with a tap, with the words of HR for how something stands. */
export function HrFold({ statuses = [], ...rest }: { title: string; summary: string; statuses?: readonly StatusName[]; children: ReactNode }) {
  return <Fold {...rest} statuses={statuses.map(statusOf)} />;
}
