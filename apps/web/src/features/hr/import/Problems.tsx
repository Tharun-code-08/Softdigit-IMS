import { useState } from 'react';
import type { CheckedImport, ImportProblem } from '@/hooks/use-employee-import';
import { Badge } from '../ui/basics';
import { Segmented } from '../ui/page';
import { DataTable, Pagination, usePages, type Column } from '../ui/table';

type Line = ImportProblem & { id: string; row: number; name: string | null };
const KINDS = ['All', 'Only errors'] as const;

/** One line for each problem, in the order of the file. */
export function Problems({ checked }: { checked: Pick<CheckedImport, 'errors' | 'warnings' | 'rows'> }) {
  const [shown, setShown] = useState<(typeof KINDS)[number]>('All');
  const lines = checked.rows.flatMap((row) => row.problems.map((problem, index): Line => ({ ...problem, id: `${row.row}-${index}`, row: row.row, name: row.name })));
  const columns: Column<Line>[] = [
    { key: 'row', header: 'Row', width: 60, cell: (line) => <span className="tabular-nums">{line.row}</span> },
    { key: 'kind', header: 'Kind', width: 110, cell: (line) => <Badge status={line.kind === 'ERROR' ? 'import-error' : 'import-warning'} /> },
    { key: 'person', header: 'Employee', width: 190, cell: (line) => line.name ?? <span className="text-hr-muted">{line.row === 1 ? 'The whole file' : 'No name'}</span> },
    { key: 'column', header: 'Column', width: 190, cell: (line) => line.column ?? '' },
    { key: 'text', header: 'What to do', cell: (line) => line.text },
  ];
  const { rows, ...pager } = usePages(shown === 'All' ? lines : lines.filter((line) => line.kind === 'ERROR'), columns, shown, 25);
  if (lines.length === 0) return null;
  return (
    <>
      {checked.errors > 0 && checked.warnings > 0 && <Segmented label="Problems" value={shown} onChange={setShown} options={KINDS} />}
      <DataTable caption="Problems in the file" columns={columns} rows={rows} rowKey={(line) => line.id}>{lines.length > 25 && <Pagination pager={pager} />}</DataTable>
    </>
  );
}
