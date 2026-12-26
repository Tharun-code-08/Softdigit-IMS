import { useDues, type Due } from '@/hooks/use-dues';
import { usePaySetup } from '@/hooks/use-pay-setup';
import { formatDate } from '../data/dates';
import { rupees } from '../payroll/payroll-format';
import { PayrollTabs } from '../payroll/PayrollTabs';
import { Badge, ButtonLink, EmptyState, Note } from '../ui/basics';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, Pagination, usePages, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { DUE_STATUS, dueName } from './due-text';
import { DueDrawer } from './DueDrawer';

/** What the company has to pay to PF and ESI, until when, and what was paid. */
export function DuesPage() {
  const setup = usePaySetup();
  return (
    <>
      <PageHeader crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label: 'Registers and dues' }]} title="Registers and dues" subtitle="What the company owes for PF and ESI, added up from the approved runs." />
      <PayrollTabs />
      <Loaded query={setup}>
        {(data) => (data ? <List /> : <EmptyState icon="file" title="The new payroll is not switched on" body="Once it is switched on for your company, you see here what has to be paid for PF and ESI." action={<ButtonLink to="/hr/payroll">Open payroll</ButtonLink>} />)}
      </Loaded>
    </>
  );
}

const columnsWith = (onOpen: (id: string) => void): Column<Due>[] => [
  { key: 'due', header: 'What', cell: (due) => <button type="button" className="hr-sub-strong text-left" onClick={() => onOpen(due.id)}>{dueName(due)}</button> },
  { key: 'day', header: 'Last day', width: 150, sortBy: ({ dueOn }) => dueOn ?? '', cell: ({ dueOn, movedReason }) => <>{dueOn ? formatDate(dueOn) : 'Not known'}{movedReason && <span className="hr-foot block text-hr-muted">Changed</span>}</> },
  { key: 'amount', header: 'To pay', width: 130, right: true, cell: ({ amount, waits }) => rupees(waits ? null : amount) },
  { key: 'paid', header: 'Paid', width: 130, right: true, cell: ({ paid }) => rupees(paid) },
  { key: 'state', header: 'State', width: 150, cell: ({ state, waits }) => (state ? <Badge status={DUE_STATUS[state]} /> : <span className="text-hr-muted">{waits ? 'Run sent back' : 'The Owner knows'}</span>) },
];

function List() {
  const dues = useDues();
  const [openId, setOpenId] = useParam('open');
  const columns = columnsWith(setOpenId);
  const { rows, sorting, ...pager } = usePages(dues.data ?? [], columns, '', 24);
  const opened = dues.data?.find(({ id }) => id === openId);
  return (
    <Loaded query={dues}>
      {(all) => (all.length === 0
        ? <EmptyState icon="file" title="Nothing is due yet" body="PF and ESI of a month show here once its payroll run is approved." action={<ButtonLink to="/hr/payroll">Open payroll</ButtonLink>} />
        : (
          <>
            <DataTable caption="What is due" columns={columns} rows={rows} sorting={sorting} rowKey={({ id }) => id} onOpen={({ id }) => setOpenId(id)}>{all.length > 24 && <Pagination pager={pager} />}</DataTable>
            <Note icon="info">Nothing is paid or filed from here. Pay at the portal of the authority, then enter the challan.</Note>
            {opened && <DueDrawer due={opened} onClose={() => setOpenId(null)} />}
          </>
        ))}
    </Loaded>
  );
}
