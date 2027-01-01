import type { ComponentProps } from 'react';
import { FoldedRow } from '@/components/kit/ListPage';
import { statusOf, type StatusName } from '@/lib/hr/status-words';

/** The lists of HR are those of the whole app. Their query keys start with a name from lib/hr/hr-keys. */
export { FilterLine as HrFilterLine, ListBar as HrListBar, ListPage as HrList } from '@/components/kit/ListPage';
export type { Fact as HrFact } from '@/components/kit/ListPage';

/** The row of the kit for a wide table, with the words of HR for how something stands. */
export function HrFoldedRow({ statuses, ...rest }: Omit<ComponentProps<typeof FoldedRow>, 'statuses'> & { statuses?: readonly StatusName[] }) {
  return <FoldedRow {...rest} statuses={statuses?.map(statusOf)} />;
}
