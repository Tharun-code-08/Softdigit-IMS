import { useState } from 'react';
import type { EmployeeRef } from '@/hooks/use-employees';
import { usePersonLeave } from '@/hooks/use-leave';
import { useLeaveRequests } from '@/hooks/use-leave-requests';
import { useIsOwnRecord } from '../door/use-hr-can';
import { Button, Card, CardTitle, Note, TextLink } from '../ui/basics';
import { Loaded } from '../ui/page';
import { useParam } from '../ui/use-param';
import { OWN_LEAVE } from './leave-text';
import { LeaveDrawer } from './LeaveDrawer';
import { LeaveTable } from './LeaveTable';
import { BalanceOf } from './PersonLeaveDrawer';
import { RecordLeaveDialog } from './RecordLeaveDialog';

/** The leave of one person: what is left, and every leave that they asked for or HR recorded. */
export function LeaveTab({ person }: { person: EmployeeRef }) {
  const balances = usePersonLeave(person.id);
  const list = useLeaveRequests({ employeeId: person.id });
  const [open, setOpen] = useParam('open');
  const [recording, setRecording] = useState(false);
  const isOwn = useIsOwnRecord({ id: person.id });
  return (
    <>
      {isOwn && <Note icon="lock">{OWN_LEAVE}</Note>}
      <Loaded query={balances}>
        {({ balances: all, lateDays }) => {
          const counted = all.filter(({ left }) => left !== null);
          return (
            <Card>
              <CardTitle action={<TextLink to={`/hr/leave/balances?open=${person.id}`}>Every line</TextLink>}>What is left</CardTitle>
              {counted.length === 0 ? <p className="hr-sub border-t border-hr-pressed px-4 py-3 text-hr-muted">This person has no days of leave here.</p> : (
                <ul aria-label="What is left">
                  {counted.map((balance) => <li key={balance.typeId} className="border-t border-hr-pressed px-4 py-3"><BalanceOf balance={balance} late={balance.kind === 'DAY_OFF_OWED' ? lateDays : 0} /></li>)}
                </ul>
              )}
            </Card>
          );
        }}
      </Loaded>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="hr-headline">Leave</h2>
        <Button size="small" icon="plus" onClick={() => setRecording(true)}>Record leave</Button>
      </div>
      <Loaded query={list}>
        {(rows) => (rows.length > 0
          ? <LeaveTable ofOnePerson list={list} rows={rows} onOpen={setOpen} />
          : <p className="hr-sub text-hr-muted">There is no leave yet.</p>)}
      </Loaded>
      {open && <LeaveDrawer key={open} id={open} onClose={() => setOpen(null)} />}
      {recording && <RecordLeaveDialog people={[person]} onClose={() => setRecording(false)} />}
    </>
  );
}
