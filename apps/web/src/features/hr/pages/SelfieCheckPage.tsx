import { useState } from 'react';
import { useHr } from '../api/hooks';
import { addDays } from '../data/dates';
import type { AttendanceRow } from '../data/types';
import { useMe } from '../me';
import { Badge, Button, EmptyState, Note } from '../ui/basics';
import { SelfieFrame } from '../ui/charts';
import { Modal } from '../ui/dialogs';
import { DateField, FilterChips } from '../ui/fields';
import { Loaded, PageHeader, Stepped } from '../ui/page';
import { useParam } from '../ui/use-param';

const SHOW = { in: 'Check-in', out: 'Check-out', flagged: 'Flagged' } as const;
type Show = keyof typeof SHOW;
const has = (row: AttendanceRow, show: Show) => Boolean(row.evidence) && (show === 'in' ? Boolean(row.in) : show === 'out' ? Boolean(row.out) && !row.byHand : Boolean(row.flag));

export function SelfieCheckPage() {
  const { today } = useMe();
  const [date, setDate] = useParam('date', today);
  const [show, setShow] = useParam('show', 'in');
  const [asked, setAsked] = useState(false);
  const attendance = useHr('attendance', date);
  const filter: Show = show in SHOW ? (show as Show) : 'in';

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Attendance', to: '/hr/attendance' }, { label: 'Selfie check' }]}
        title="Selfie check"
        subtitle="Check-in and check-out selfies for one day. Visible to HR only. Each is deleted 6 months after it was taken."
        actions={<Button look="secondary" icon="shield" onClick={() => setAsked(true)}>Who can see this</Button>}
      />
      <Loaded query={attendance}>
        {(rows) => {
          const shown = rows.filter((row) => has(row, filter));
          return (
            <>
              <div className="flex items-center gap-2">
                <Stepped what="day" onPrevious={() => setDate(addDays(date, -1))} onNext={date < today ? () => setDate(addDays(date, 1)) : undefined}>
                  <DateField label="Date" hideLabel value={date} onChange={(value) => setDate(value > today ? today : value)} className="w-[220px]" />
                </Stepped>
                <FilterChips label="Show" value={filter} onChange={setShow} options={(Object.keys(SHOW) as Show[]).map((value) => ({ value, label: SHOW[value], count: rows.filter((row) => has(row, value)).length }))} />
              </div>
              {shown.length > 0 ? (
                <ul className="flex flex-wrap items-start gap-4">
                  {shown.map((row) => (
                    <li key={row.employeeId} className="flex w-[206px] flex-col gap-2.5 rounded-hr-card border border-hr-line bg-hr-surface p-3">
                      <SelfieFrame name={row.name} className="h-[200px] w-full" />
                      <span><span className="hr-sub-strong block">{row.name}</span><span className="hr-foot block text-hr-muted">{filter === 'out' ? `Out ${row.out}` : `In ${row.in}`}</span></span>
                      <span><Badge status={row.flag ?? 'no-flag'} /></span>
                    </li>
                  ))}
                </ul>
              ) : <EmptyState icon="people" title="No selfies to show" body={filter === 'out' ? 'Nobody has checked out yet on this day.' : 'The app sent none for this day, or they are more than 6 months old.'} />}
              <Note icon="lock">Selfies are never shown in the phone app, and never to managers.</Note>
            </>
          );
        }}
      </Loaded>
      {asked && (
        <Modal title="Who can see selfies" onClose={() => setAsked(false)} footer={<Button onClick={() => setAsked(false)}>Done</Button>}>
          <p className="hr-body">Only HR can open this page. Selfies are never shown in the phone app, and never to managers.</p>
          <p className="hr-body">A person looks at them. The system does not recognise faces. Each selfie is deleted 6 months after it was taken.</p>
        </Modal>
      )}
    </>
  );
}
