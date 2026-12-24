import { useState } from 'react';
import { useAttendanceDay, type DayRow, type Punch } from '@/hooks/use-attendance';
import { addDays } from '../data/dates';
import { companyToday } from '../payroll/payroll-format';
import { Badge, Button, EmptyState, Note } from '../ui/basics';
import { SelfieFrame } from '../ui/charts';
import { Modal } from '../ui/dialogs';
import { DateField, FilterChips } from '../ui/fields';
import { Loaded, PageHeader, Stepped } from '../ui/page';
import { useParam } from '../ui/use-param';
import { dayIn, timeOn } from './clock';
import { isPhotoComing, MARK, PUNCH_STATE } from './day-text';
import { NotUpToDate } from './NotUpToDate';
import { ViewPhoto } from './ViewPhoto';

const SHOW = { in: 'Check-in', out: 'Check-out', look: 'To look at' } as const;
type Show = keyof typeof SHOW;
type Selfie = { row: DayRow; punch: Punch };

const inShow = ({ punch }: Selfie, show: Show) => (show === 'look' ? punch.state === 'TO_CHECK' || punch.state === 'REFUSED' : punch.kind === (show === 'in' ? 'IN' : 'OUT'));

/** Every check-in and check-out with a photo. No photo is loaded before somebody presses "View". */
export function SelfieCheckPage() {
  const today = companyToday();
  const [address, setDate] = useParam('date');
  const date = dayIn(address, today);
  const [show, setShow] = useParam('show', 'in');
  const [asked, setAsked] = useState(false);
  const attendance = useAttendanceDay({ date });
  const filter: Show = show in SHOW ? (show as Show) : 'in';
  // While a year is typed the box already gives days like 0002-01-01.
  const goTo = (day: string) => { if (/^20\d\d-/.test(day)) setDate(dayIn(day, today)); };
  const selfies = (attendance.data ?? []).flatMap((row) => row.day.punches.filter((punch) => punch.photo !== 'NONE').map((punch): Selfie => ({ row, punch })));
  const shown = selfies.filter((selfie) => inShow(selfie, filter));

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Attendance', to: '/hr/attendance' }, { label: 'Selfie check' }]}
        title="Selfie check"
        subtitle="Check-in and check-out selfies for one day, for HR and the Owner. Each is deleted 6 months after it was taken."
        actions={<Button look="secondary" icon="shield" onClick={() => setAsked(true)}>Who can see this</Button>}
      />
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Stepped what="day" onPrevious={() => goTo(addDays(date, -1))} onNext={date < today ? () => goTo(addDays(date, 1)) : undefined}>
            <DateField label="Date" hideLabel value={date} onChange={goTo} className="w-[220px]" />
          </Stepped>
        </div>
        <FilterChips label="Show" value={filter} onChange={setShow} options={(Object.keys(SHOW) as Show[]).map((value) => ({ value, label: SHOW[value], count: attendance.data && selfies.filter((selfie) => inShow(selfie, value)).length }))} />
      </div>
      <NotUpToDate query={attendance} />
      <Loaded query={attendance}>
        {() => (
          <>
            {shown.length > 0 ? (
              <ul className="flex flex-wrap items-start gap-4">{shown.map((selfie) => <SelfieCard key={selfie.punch.id} {...selfie} />)}</ul>
            ) : <EmptyState icon="people" title="No selfies to show" body="The app sent none of this kind for this day, or they are more than 6 months old." />}
            <Note icon="lock">A selfie opens only with “View”, and each time is recorded. The phone app and managers never see them.</Note>
          </>
        )}
      </Loaded>
      {asked && (
        <Modal title="Who can see selfies" onClose={() => setAsked(false)} footer={<Button onClick={() => setAsked(false)}>Done</Button>}>
          <p className="hr-body">Only HR and the Owner can open this page. Selfies are never shown in the phone app, and never to managers.</p>
          <p className="hr-body">A person looks at them. The system does not recognise faces. Each selfie is deleted 6 months after it was taken.</p>
        </Modal>
      )}
    </>
  );
}

function SelfieCard({ row, punch }: Selfie) {
  const at = `${punch.kind === 'IN' ? 'In' : 'Out'} ${timeOn(row.day.date, punch.time)}`;
  return (
    <li className="flex w-[206px] flex-col gap-2.5 rounded-hr-card border border-hr-line bg-hr-surface p-3">
      <SelfieFrame className="h-[200px] w-full" />
      <span><span className="hr-sub-strong block">{row.name}</span><span className="hr-foot block text-hr-muted">{at}</span></span>
      <span className="flex flex-wrap gap-1"><Badge status={PUNCH_STATE[punch.state]} />{punch.marks.map((mark) => <Badge key={mark} status={MARK[mark]} />)}</span>
      {punch.photo === 'HERE' && <ViewPhoto punch={punch} about={`${row.name}, ${at}`} />}
      {isPhotoComing(punch) && <span className="hr-foot text-hr-muted">Photo still to come</span>}
    </li>
  );
}
