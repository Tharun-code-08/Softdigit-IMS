import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useHr, useHrSave } from '../api/hooks';
import { formatMonth, formatRupees, MONTH_OPTIONS } from '../data/dates';
import type { PayrollRun } from '../data/types';
import { useMe } from '../me';
import { Badge, Banner, Button, ButtonLink, EmptyState, TextLink } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { SelectField, TextArea } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { PayrollTabs } from './shared';

const amount = (run: PayrollRun, value: number) => (run.payslips.length ? formatRupees(value) : 'None');

const COLUMNS: Column<PayrollRun>[] = [
  { key: 'period', header: 'Period', cell: (run) => formatMonth(run.month) },
  { key: 'status', header: 'Status', width: 140, cell: (run) => <Badge status={`run-${run.status}`} /> },
  { key: 'staff', header: 'Staff', width: 80, right: true, cell: (run) => run.totals.staff },
  { key: 'gross', header: 'Gross', width: 140, right: true, cell: (run) => amount(run, run.totals.gross) },
  { key: 'net', header: 'Net', width: 140, right: true, cell: (run) => amount(run, run.totals.net) },
  {
    key: 'actions', header: <span className="sr-only">Actions</span>, width: 90, right: true,
    cell: (run) => <ButtonLink look="secondary" size="small" to={`/hr/payroll/runs/${run.month}`} aria-label={`Open ${formatMonth(run.month)}`}>Open</ButtonLink>,
  },
];

/** The site lists the latest 24. */
const LISTED = 24;

export function PayrollRunsPage() {
  const { today } = useMe();
  const navigate = useNavigate();
  const runs = useHr('runs');
  const [start, setStart] = useParam('start');
  const [month, setMonth] = useState(today.slice(5, 7));
  const [year, setYear] = useState(today.slice(0, 4));
  return (
    <>
      <PageHeader crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label: 'Runs' }]} title="Payroll" subtitle="One run for each month. The latest 24 are listed." />
      <PayrollTabs />
      <div className="flex items-end gap-3">
        <PeriodFields month={month} year={year} onMonth={setMonth} onYear={setYear} />
        <Button icon="plus" onClick={() => setStart(`${year}-${month}`)}>Start a run</Button>
      </div>
      <Loaded query={runs}>
        {(all) => (
          <>
            {all.length
              ? <DataTable caption="Payroll runs" columns={COLUMNS} rows={all.slice(0, LISTED)} rowKey={(run) => run.month} onOpen={(run) => navigate(`/hr/payroll/runs/${run.month}`)} />
              : <EmptyState icon="file" title="No runs yet" body="Start your first run for a month." />}
            {start && <StartDialog key={start} period={start} taken={all.map((run) => run.month)} onClose={() => setStart(null)} />}
          </>
        )}
      </Loaded>
    </>
  );
}

type PeriodProps = { month: string; year: string; onMonth: (month: string) => void; onYear: (year: string) => void; error?: boolean };

function PeriodFields({ month, year, onMonth, onYear, error }: PeriodProps) {
  const { today } = useMe();
  const thisYear = Number(today.slice(0, 4));
  return (
    <>
      <SelectField label="Month" value={month} onChange={onMonth} options={MONTH_OPTIONS} className="w-[180px]" error={error ? 'Choose a month without a run.' : null} />
      <SelectField label="Year" value={year} onChange={onYear} options={[thisYear - 1, thisYear, thisYear + 1].map((n) => ({ value: String(n), label: String(n) }))} className="w-[130px]" />
    </>
  );
}

function StartDialog({ period, taken, onClose }: { period: string; taken: string[]; onClose: () => void }) {
  const { company } = useMe();
  const navigate = useNavigate();
  const save = useHrSave('startRun', { done: 'Run started' });
  const [year, setYear] = useState(period.slice(0, 4));
  const [month, setMonth] = useState(period.slice(5, 7));
  const [note, setNote] = useState('');
  const chosen = `${year}-${month}`;
  const exists = taken.includes(chosen);
  return (
    <Modal
      title="Start a run"
      subtitle={company}
      busy={save.busy}
      onClose={onClose}
      onSubmit={() => { if (!exists) save.mutate({ month: chosen, note }, { onSuccess: () => navigate(`/hr/payroll/runs/${chosen}`) }); }}
      footer={<><CancelButton busy={save.busy} onClick={onClose} /><Button type="submit" busy={save.busy && 'Starting'} disabled={exists}>Start the run</Button></>}
    >
      {exists && (
        <Banner tone="danger" title={`${formatMonth(chosen)} already has a run`} message="Open it instead. A month cannot have two runs." action={<TextLink to={`/hr/payroll/runs/${chosen}`}>Open</TextLink>} />
      )}
      <div className="grid grid-cols-2 items-start gap-4 [&>*]:w-full"><PeriodFields month={month} year={year} onMonth={setMonth} onYear={setYear} error={exists} /></div>
      {!exists && <TextArea label="Notes (optional)" placeholder="Write a note" helper="Up to 500 characters." maxLength={500} value={note} onChange={setNote} />}
    </Modal>
  );
}
