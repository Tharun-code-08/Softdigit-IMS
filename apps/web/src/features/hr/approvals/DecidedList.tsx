import { fetchApprovals, useApprovals, type ApprovalsAsked, type Decided } from '@/hooks/use-hr-approvals';
import type { CsvColumn } from '@/lib/csv';
import { stampText } from '../attendance/clock';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { addDays, formatDay, formatDayShort } from '../data/dates';
import { companyToday } from '../payroll/payroll-format';
import { Badge, Button, EmptyState } from '../ui/basics';
import { Loaded } from '../ui/page';
import { STATUS } from '../ui/status';
import { DataTable, PersonCell, type Column } from '../ui/table';
import { DECISION, decidedDetails, KIND } from './approval-text';
import { ExportButton, ListFoot, TextLines } from './list-parts';

/** The server shows so many days. */
export const SHOWN_DAYS = 30;
const byText = ({ by }: Decided) => by ?? 'A former user';

const EXPORT: CsvColumn<Decided>[] = [
  { header: 'Employee number', value: (line) => line.employeeCode },
  { header: 'Name', value: (line) => line.name },
  { header: 'Shop', value: (line) => line.shop?.name },
  { header: 'What', value: (line) => KIND[line.kind].one },
  { header: 'Day', value: (line) => line.date && formatDay(line.date) },
  { header: 'Decision', value: (line) => STATUS[DECISION[line.decision]].label },
  { header: 'Details', value: (line) => decidedDetails(line).join('\n') },
  { header: 'Decided by', value: byText },
  { header: 'Decided at', value: (line) => stampText(line.at) },
];

type DecidedListProps = { asked: ApprovalsAsked; onOpen: (line: Decided) => void; onShowAll: () => void };

export function DecidedList({ asked, onOpen, onShowAll }: DecidedListProps) {
  const today = companyToday();
  const list = useApprovals('DECIDED', asked);
  const columns: Column<Decided>[] = [
    { key: 'name', header: 'Name', width: 190, cell: (line) => <PersonCell name={line.name} sub={line.shop?.name ?? 'No shop'} onOpen={() => onOpen(line)} /> },
    { key: 'what', header: 'What', width: 110, cell: ({ kind, date }) => <TextLines strong lines={[KIND[kind].one, date ? formatDayShort(date) : '']} /> },
    { key: 'decision', header: 'Decision', width: 150, cell: ({ decision }) => <Badge status={DECISION[decision]} /> },
    { key: 'details', header: 'Details', cell: (line) => <TextLines lines={decidedDetails(line)} /> },
    { key: 'by', header: 'Decided by', width: 170, cell: (line) => <TextLines strong lines={[byText(line), stampText(line.at)]} /> },
  ];
  return (
    <>
      <NotUpToDate query={list} />
      <Loaded query={list}>
        {(lines) => (lines.length === 0 ? (
          asked.kind || asked.shopId
            ? <EmptyState icon="filter" title="Nothing of this was decided" body="Choose another kind or another shop, or show everything." action={<Button look="secondary" size="small" onClick={onShowAll}>Show everything</Button>} />
            : <EmptyState icon="clock" title="Nothing decided yet" body={`What is decided stands here for ${SHOWN_DAYS} days.`} />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <p className="hr-foot min-w-0 flex-1 text-hr-muted">Everything older is in the change history.</p>
              <ExportButton file={{ name: `approvals-decided-${today}`, from: addDays(today, -SHOWN_DAYS), to: today, shopId: asked.shopId, rows: () => fetchApprovals('DECIDED', asked), columns: EXPORT }} />
            </div>
            <DataTable caption="What was decided" columns={columns} rows={lines} rowKey={(line) => `${line.kind} ${line.id}`} onOpen={onOpen}>
              <ListFoot list={list} text={`${lines.length} decided`} />
            </DataTable>
          </>
        ))}
      </Loaded>
    </>
  );
}
