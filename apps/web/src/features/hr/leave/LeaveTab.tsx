import { useState } from 'react';
import type { EmployeeRef } from '@/hooks/use-employees';
import { usePersonLeave } from '@/hooks/use-leave';
import { useLeaveRequests, type LeaveRow } from '@/hooks/use-leave-requests';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { companyToday } from '../payroll/payroll-format';
import { Button, ButtonLink, Card, CardTitle, DetailList, DetailRow, EmptyState } from '../ui/basics';
import { Loaded } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { datesText, daysText } from './leave-text';
import { LeaveDrawer } from './LeaveDrawer';
import { RecordLeaveDialog } from './RecordLeaveDialog';
import { LEAVE_COLUMNS, MoreLeave } from './RequestsPage';

/** The leave of one person: what is left, and every leave. `from`: the first day of leave. */
export function LeaveTab({ employee, from, mayRecord }: { employee: EmployeeRef; from: string; mayRecord: boolean }) {
  const balances = usePersonLeave(employee.id);
  const leaves = useLeaveRequests({ employeeId: employee.id });
  const [open, setOpen] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const today = companyToday();
  const columns: Column<LeaveRow>[] = LEAVE_COLUMNS.map((column) => (column.key === 'dates' ? { ...column, width: undefined, cell: (row) => <button type="button" onClick={() => setOpen(row.id)} className="hr-sub-strong rounded text-left text-hr-accent hover:underline">{datesText(row)}</button> } : column));
  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardTitle action={<ButtonLink look="secondary" size="small" to={`/hr/leave/balances?open=${encodeURIComponent(employee.id)}`}>Every line</ButtonLink>}>What is left</CardTitle>
        <div className="border-t border-hr-pressed px-4 py-3">
          <NotUpToDate query={balances} />
          <Loaded query={balances}>
            {(person) => {
              const counted = person.balances.filter(({ left }) => left !== null);
              if (!counted.length) return <p className="hr-sub text-hr-muted">This person has no days of leave here.</p>;
              return <DetailList>{counted.map(({ typeId, name, left, comingLeave }) => <DetailRow key={typeId} label={name}>{daysText(left!)}{comingLeave > 0 && `, with ${daysText(comingLeave)} coming`}</DetailRow>)}</DetailList>;
            }}
          </Loaded>
        </div>
      </Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="hr-title-3">Leave</h2>
        {mayRecord && <Button size="small" icon="edit" onClick={() => setRecording(true)}>Record leave</Button>}
      </div>
      <NotUpToDate query={leaves} />
      <Loaded query={leaves}>
        {(rows) => (rows.length === 0
          ? <EmptyState icon="sun" title="No leave has been recorded yet." body={`${employee.name} has had no leave here so far.`} />
          : <DataTable caption={`Leave of ${employee.name}`} columns={columns} rows={rows} rowKey={(row) => row.id} onOpen={(row) => setOpen(row.id)}><MoreLeave query={leaves} /></DataTable>)}
      </Loaded>
      {open && <LeaveDrawer key={open} id={open} onClose={() => setOpen(null)} />}
      {recording && <RecordLeaveDialog start={{ people: [employee], from: today < from ? from : today }} onClose={() => setRecording(false)} />}
    </div>
  );
}
