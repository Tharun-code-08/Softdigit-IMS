import type { ReactNode } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useEmployeeShops } from '@/hooks/use-employees';
import { MOST_PAY_MONTHS, useCostByShop, usePayReportFile, useSalaryRegister, type PayReport, type PayReportAsked, type RegisterRow, type ShopCost } from '@/hooks/use-pay-reports';
import { usePaySetup } from '@/hooks/use-pay-setup';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { checkExportAllowed } from '@/lib/export-gate';
import { ALL_SHOPS, ShopField, shopIdOf } from '../attendance/ShopField';
import { addMonths, formatMonth } from '../data/dates';
import { companyToday, monthInAddress, people, rupees } from '../payroll/payroll-format';
import { TYPES } from '../payslips/payslip-text';
import { Banner, Button, ButtonLink, EmptyState, LoadProblem, Note, Tile } from '../ui/basics';
import { ActionMenu } from '../ui/dialogs';
import { DateField, TextField } from '../ui/fields';
import { Loaded, PageHeader, TabLinks } from '../ui/page';
import { saveFile } from '../ui/save-file';
import { DataTable, Pagination, PersonCell, usePages, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { useSearchBox } from '../ui/use-search-box';
import { PAY_REPORTS } from './pay-report-text';
import { NobodyFound } from './ReportNotes';
import { isSearched } from './report-text';

const FORMATS = [{ format: 'xlsx', label: 'Excel' }, { format: 'csv', label: 'CSV' }] as const;

function problemOf({ from, to }: PayReportAsked): string | null {
  if (to < from) return 'The last month cannot be before the first one.';
  return addMonths(from, MOST_PAY_MONTHS - 1) < to ? `Choose at most ${MOST_PAY_MONTHS} months.` : null;
}

/** The salary register and the cost by shop: salary months, one shop or all, and a file. */
export function PayReportPage({ report }: { report: PayReport }) {
  const setup = usePaySetup();
  const { title, subtitle } = PAY_REPORTS[report];
  if (setup.data) return <Report key={report} report={report} />;
  return (
    <>
      <PageHeader crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Reports' }, { label: title }]} title={title} subtitle={subtitle} />
      <Loaded query={setup}>{() => <EmptyState icon="file" title="This report is not switched on" body="It comes with the new payroll." action={<ButtonLink to="/hr/payroll">Open payroll</ButtonLink>} />}</Loaded>
    </>
  );
}

function Report({ report }: { report: PayReport }) {
  const [params, setParams] = useSearchParams();
  const [shop, setShop] = useParam('shop', ALL_SHOPS);
  const [typed, setTyped, search] = useSearchBox();
  const shops = useEmployeeShops();
  const file = usePayReportFile(report);
  const { title, subtitle } = PAY_REPORTS[report];
  // Last month is the newest one that can have an approved run on most days.
  const newest = addMonths(companyToday().slice(0, 7), -1);
  const to = monthInAddress(params.get('to')) ?? monthInAddress(params.get('from')) ?? newest;
  const from = monthInAddress(params.get('from')) ?? to;
  const shopId = shopIdOf(shop);
  const asked: PayReportAsked = { from, to, ...(shopId && { shopId }) };
  const problem = problemOf(asked);
  const setMonth = (which: 'from' | 'to') => (month: string) => setParams((now) => { const all = new URLSearchParams(now); all.set('from', from); all.set('to', to); all.set(which, month); return all; }, { replace: true });
  const isRegister = report === 'salary-register';

  async function save(format: (typeof FORMATS)[number]['format']) {
    if (!checkExportAllowed()) return;
    try {
      saveFile(await file.mutateAsync({ ...asked, ...(isRegister && search && { search }), format }), `${report}-${from}${from === to ? '' : `-to-${to}`}.${format}`);
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not export the report') });
    }
  }
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Reports' }, { label: title }]}
        title={title}
        subtitle={subtitle}
        actions={(
          <ActionMenu
            trigger={<Button look="secondary" icon="download" busy={file.isPending && 'Exporting'} disabled={problem !== null}>Export</Button>}
            label="Save as"
            items={FORMATS.map(({ format, label }) => ({ label, icon: 'file', onSelect: () => void save(format) }))}
          />
        )}
      />
      <TabLinks label="Reports about pay" tabs={(Object.keys(PAY_REPORTS) as PayReport[]).map((name) => ({ label: PAY_REPORTS[name].title, to: `${PAY_REPORTS[name].to}?${params.toString()}` }))} />
      <div className="flex flex-wrap items-start gap-3">
        <DateField kind="month" label="From" value={from} onChange={setMonth('from')} className="w-[200px]" />
        <DateField kind="month" label="To" value={to} onChange={setMonth('to')} error={problem ?? undefined} className="w-[200px]" />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <ShopField shops={{ ...shops, data: shops.data?.map(({ id, shopName }) => ({ id, name: shopName })) }} value={shop} onChange={setShop} />
        {isRegister && <TextField type="search" label="Search by name or number" hideLabel leading="search" placeholder="Search name or number" value={typed} onChange={setTyped} className="w-[260px]" />}
      </div>
      {shops.isLoadingError && <LoadProblem what="list of shops" error={shops.error} onRetry={() => void shops.refetch()} />}
      {!problem && (isRegister ? <SalaryRegister asked={asked} search={search} onClearSearch={() => setTyped('')} /> : <CostByShop asked={asked} />)}
    </>
  );
}

const LeftOut = ({ count }: { count: number }) => count > 0 && <Banner tone="neutral" icon="lock" title={`${people(count)} ${count === 1 ? 'is' : 'are'} in the Owner's run`} message="Only the Owner sees this pay, so it is not in this report." />;
/** Only the Owner is told, and has everybody in the report. */
const HoldsHidden = ({ isSo = false }: { isSo?: boolean }) => isSo && <Banner tone="neutral" icon="lock" title="Pay that only you see is in this report" message="It is in the file too. Nobody else gets it in theirs." />;
/** Only where the report shows what the company paid on top. */
const OlderPayroll = ({ count }: { count: number }) => count > 0 && <Note icon="info">{`${count} ${count === 1 ? 'payslip is' : 'payslips are'} of the payroll of before, which does not know what the company paid on top. So that is not in the cost.`}</Note>;
const Nothing = (): ReactNode => <EmptyState icon="file" title="No approved payroll" body="Payslips show here once the run of their month is approved. Choose other months or another shop." />;

function SalaryRegister({ asked, search, onClearSearch }: { asked: PayReportAsked; search: string; onClearSearch: () => void }) {
  const navigate = useNavigate();
  const query = useSalaryRegister(asked);
  const lines = query.data?.report.columns ?? [];
  const shown = (query.data?.report.rows ?? []).filter((row) => isSearched(row, search));
  const isRange = asked.from !== asked.to;
  const columns: Column<RegisterRow>[] = [
    { key: 'name', header: 'Employee', cell: ({ name, employeeCode, employeeId, type }) => <PersonCell name={name} sub={[employeeCode, TYPES[type]].filter(Boolean).join(', ')} to={`/hr/employees/${employeeId}?tab=payslips`} />, sortBy: ({ name }) => name },
    ...(isRange ? [{ key: 'month', header: 'Month', width: 130, cell: ({ month }: RegisterRow) => formatMonth(month), sortBy: ({ month }: RegisterRow) => month }] : []),
    ...lines.map(({ type, name }, index): Column<RegisterRow> => ({ key: `${type}:${name}`, header: name, width: 120, right: true, cell: ({ amounts }) => rupees(amounts[index]) })),
    { key: 'gross', header: 'Gross', width: 120, right: true, cell: ({ gross }) => rupees(gross), sortBy: ({ gross }) => Number(gross) },
    { key: 'deductions', header: 'Deductions', width: 120, right: true, cell: ({ deductions }) => rupees(deductions) },
    { key: 'net', header: 'Net', width: 120, right: true, cell: ({ net }) => <span className="font-semibold">{rupees(net)}</span>, sortBy: ({ net }) => Number(net) },
  ];
  const { rows, sorting, ...pager } = usePages(shown, columns, `${asked.from} ${asked.to} ${asked.shopId ?? ''} ${search}`, 25);
  return (
    <Loaded query={query}>
      {({ report: { rows: all, totals }, inOwnersRun, holdsHidden }) => (
        <>
          <LeftOut count={inOwnersRun} />
          <HoldsHidden isSo={holdsHidden} />
          {all.length === 0 ? <Nothing /> : (
            <>
              <div className="flex flex-wrap gap-4">
                <Tile title="Gross" value={rupees(totals.gross)} caption="earnings" icon="plus" />
                <Tile title="Deductions" value={rupees(totals.deductions)} caption="taken off" icon="minus" />
                <Tile title="Net" value={rupees(totals.net)} caption="after deductions" icon="check-circle" tone="violet" />
              </div>
              {shown.length === 0 ? <NobodyFound search={search} onClear={onClearSearch} /> : <DataTable caption="Salary register" columns={columns} rows={rows} rowKey={({ id }) => id} sorting={sorting} onOpen={({ employeeId }) => navigate(`/hr/employees/${employeeId}?tab=payslips`)}><Pagination pager={pager} /></DataTable>}
            </>
          )}
        </>
      )}
    </Loaded>
  );
}

/** Only where some shop has it: most months have none. */
const TAKEN_BACK: Column<ShopCost> = { key: 'takenBack', header: 'Overpaid pay taken back', width: 150, right: true, cell: ({ takenBack }) => rupees(takenBack) };
const COST_COLUMNS: Column<ShopCost>[] = [
  { key: 'shop', header: 'Shop', cell: ({ shop }) => <span className="hr-sub-strong">{shop?.name ?? 'No shop'}</span>, sortBy: ({ shop }) => shop?.name ?? '' },
  { key: 'people', header: 'People', width: 80, right: true, cell: ({ people: count }) => count, sortBy: ({ people: count }) => count },
  { key: 'gross', header: 'Gross pay', width: 130, right: true, cell: ({ gross }) => rupees(gross) },
  { key: 'pf', header: 'PF, pension and insurance', width: 160, right: true, cell: ({ pf, pension, insurance }) => rupees(pf === null ? null : Number(pf) + Number(pension) + Number(insurance)) },
  { key: 'esi', header: 'ESI', width: 110, right: true, cell: ({ esi }) => rupees(esi) },
  { key: 'welfare', header: 'Welfare fund', width: 120, right: true, cell: ({ welfareFund }) => rupees(welfareFund) },
  { key: 'total', header: 'Cost', width: 130, right: true, cell: ({ total }) => <span className="font-semibold">{rupees(total)}</span>, sortBy: ({ total }) => Number(total) },
];

function CostByShop({ asked }: { asked: PayReportAsked }) {
  const query = useCostByShop(asked);
  return (
    <Loaded query={query}>
      {({ report: { rows, adminCharge, total, withoutCompanyPart }, inOwnersRun, holdsHidden }) => (
        <>
          <LeftOut count={inOwnersRun} />
          <HoldsHidden isSo={holdsHidden} />
          {rows.length === 0 ? <Nothing /> : (
            <>
              <div className="flex flex-wrap gap-4">
                {adminCharge !== null && <Tile title="PF admin charge" value={rupees(adminCharge)} caption="whole company" icon="plus" />}
                <Tile title="Cost" value={rupees(total)} caption="pay, and what the company pays on top" icon="check-circle" tone="violet" />
              </div>
              <DataTable caption="Cost by shop" columns={rows.some(({ takenBack }) => Number(takenBack ?? 0) > 0) ? COST_COLUMNS.flatMap((column) => (column.key === 'gross' ? [column, TAKEN_BACK] : [column])) : COST_COLUMNS} rows={rows} rowKey={({ shop }) => shop?.id ?? 'none'} />
              <Note icon="info">A month of a person counts whole for the home shop at the end of that month, also when they worked in two shops.</Note>
              <OlderPayroll count={withoutCompanyPart} />
            </>
          )}
        </>
      )}
    </Loaded>
  );
}
