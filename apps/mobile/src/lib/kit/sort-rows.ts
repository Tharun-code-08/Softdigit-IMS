/** Sorting the rows of a list by one of its columns, as the heads of a table do on the website (features/hr/ui/table). */
export type SortColumn<T> = { key: string; label: string; of: (row: T) => string | number };
/** `isTurned`: the other way round. */
export type Sort = { by: string; isTurned: boolean };

/**
 * Words from A to Z and days from the oldest on, numbers with the largest first: who was absent most is what one looks for. Rows that
 * are the same keep their order. The first column is the order in which the server sends them.
 */
export function sortRows<T>(rows: readonly T[], columns: readonly SortColumn<T>[], { by, isTurned }: Sort): T[] {
  const column = columns.find(({ key }) => key === by) ?? columns[0];
  if (!column || (column === columns[0] && !isTurned)) return [...rows];
  const way = isTurned ? -1 : 1;
  const compared = (one: string | number, other: string | number) => (typeof one === 'number' && typeof other === 'number' ? other - one : String(one).localeCompare(String(other)));
  return [...rows].sort((one, other) => way * compared(column.of(one), column.of(other)));
}
