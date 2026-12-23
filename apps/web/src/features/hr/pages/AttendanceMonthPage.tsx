import { useNavigate } from 'react-router-dom';
import { useHr, useHrSave } from '../api/hooks';
import { addMonths, formatMonth, monthName } from '../data/dates';
import { formatStamp } from '../data/format';
import type { AttendanceMonth, DayCode } from '../data/types';
import { useMe } from '../me';
import { Banner, Button, EmptyState } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { DateField } from '../ui/fields';
import { HrIcon } from '../ui/icons';
import { Loaded, PageHeader, Stepped } from '../ui/page';
import { useParam } from '../ui/use-param';
import { Legend, MonthGrid } from './MonthGrid';
import { exportCsv, FIRST_SHOP, ShopField } from './shared';

const count = (days: DayCode[], code: DayCode) => days.filter((day) => day === code).length;

export function AttendanceMonthPage() {
  const { today } = useMe();
  const navigate = useNavigate();
  const thisMonth = today.slice(0, 7);
  const [month, setMonth] = useParam('month', thisMonth);
  const [shop, setShop] = useParam('shop', FIRST_SHOP);
  const [locking, setLocking] = useParam('lock');
  const query = useHr('attendanceMonth', month);
  const title = formatMonth(month);
  const short = monthName(Number(month.slice(5)));

  return (
    <Loaded query={query}>
      {(data) => {
        const rows = data.rows.filter((row) => row.shopId === shop);
        const save = () => exportCsv(`attendance-${month}`, rows, [
          { header: 'Employee number', value: (row) => row.employeeId },
          { header: 'Name', value: (row) => row.name },
          ...(rows[0]?.days ?? []).map((_, index) => ({ header: String(index + 1), value: (row: (typeof rows)[number]) => row.days[index].replace('.', '') })),
          { header: 'Late', value: (row) => count(row.days, 'L') },
          { header: 'Absent', value: (row) => count(row.days, 'A') },
        ]);
        return (
          <>
            <PageHeader
              crumbs={[{ label: 'Attendance', to: '/hr/attendance' }, { label: 'Month' }]}
              title={title}
              subtitle={data.lock ? `Locked by ${data.lock.by} on ${formatStamp(data.lock.at)}.` : 'Day results from the server for everyone. Open a day to see its punches.'}
              actions={(
                <>
                  <Button look="secondary" icon="download" onClick={save}>Export</Button>
                  {!data.lock && <Button icon="lock" onClick={() => setLocking('yes')}>Lock {short}</Button>}
                </>
              )}
            />
            {data.lock && <Banner tone="neutral" icon="lock" title={`${title} is locked`} message="Corrections and manual entries are closed." />}
            <div className="flex items-center gap-2">
              <Stepped what="month" onPrevious={() => setMonth(addMonths(month, -1))} onNext={month < thisMonth ? () => setMonth(addMonths(month, 1)) : undefined}>
                <DateField kind="month" label="Month" hideLabel value={month} onChange={(value) => setMonth(value > thisMonth ? thisMonth : value)} className="w-[220px]" />
              </Stepped>
              <ShopField value={shop} onChange={setShop} />
            </div>
            {rows.length > 0 ? (
              <>
                <MonthGrid
                  caption={`Attendance for ${title}`}
                  month={month}
                  today={today}
                  rows={rows}
                  extra={[{ header: 'Late', cell: (row) => count(row.days, 'L') }, { header: 'Absent', cell: (row) => count(row.days, 'A') }]}
                  onDay={(row, date) => navigate(`/hr/attendance?date=${date}&shop=${shop}&open=${row.employeeId}`)}
                />
                <Legend codes={['P', 'L', 'A', 'V', 'H', 'W', 'R']} />
              </>
            ) : <EmptyState icon="people" title="Nobody works at this shop" body="Choose another shop to see its month." />}
            {locking && !data.lock && <LockDialog data={data} name={short} onClose={() => setLocking(null)} />}
          </>
        );
      }}
    </Loaded>
  );
}

/** "Naveen Raj on 18 Nov, Priya Raman on 12 and 21 Nov." */
function reviewText({ month, review }: AttendanceMonth) {
  const short = monthName(Number(month.slice(5))).slice(0, 3);
  const people = [...new Set(review.map((item) => item.name))];
  const daysOf = (name: string) => review.filter((item) => item.name === name).map((item) => Number(item.date.slice(8)));
  return `${people.map((name) => `${name} on ${daysOf(name).join(' and ')} ${short}`).join(', ')}.`;
}

function LockDialog({ data, name, onClose }: { data: AttendanceMonth; name: string; onClose: () => void }) {
  const lock = useHrSave('lockMonth', { done: `${name} is locked` });
  return (
    <Modal
      title={`Lock ${formatMonth(data.month)}?`}
      subtitle={`Every shop, ${data.rows.length} people`}
      busy={lock.busy}
      onClose={onClose}
      footer={(
        <>
          <CancelButton busy={lock.busy} onClick={onClose} />
          <Button icon="lock" busy={lock.busy && 'Locking'} onClick={() => lock.mutate(data.month, { onSuccess: onClose })}>Lock {name}</Button>
        </>
      )}
    >
      <p className="hr-body-medium">After locking:</p>
      <ul className="hr-sub flex flex-col gap-2">
        {[`Employees can no longer ask for corrections in ${name}.`, `Attendance for ${name} can no longer be entered by hand.`, `Payroll for ${name} can be run.`].map((line) => (
          <li key={line} className="flex gap-2.5"><HrIcon name="check" size={18} className="mt-px shrink-0 text-hr-accent" />{line}</li>
        ))}
      </ul>
      {data.review.length > 0 && (
        <Banner
          tone="warning"
          title={data.review.length === 1 ? '1 day still needs review' : `${data.review.length} days still need review`}
          message={reviewText(data)}
          action={<button type="button" onClick={onClose} className="hr-sub-strong rounded text-hr-accent hover:underline">Show</button>}
        />
      )}
    </Modal>
  );
}
