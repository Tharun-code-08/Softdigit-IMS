import { useSearchParams } from 'react-router-dom';
import type { Report, ReportFormat } from '@/hooks/use-attendance-reports';
import { useHrShops } from '@/hooks/use-hr-setup';
import { ALL_SHOPS, ShopField, shopIdOf } from '../attendance/ShopField';
import { companyToday } from '../payroll/payroll-format';
import { Button, LoadProblem } from '../ui/basics';
import { ActionMenu } from '../ui/dialogs';
import { DateField, FilterChips, TextField } from '../ui/fields';
import { PageHeader, TabLinks } from '../ui/page';
import { useParam } from '../ui/use-param';
import { useSearchBox } from '../ui/use-search-box';
import { DaysReport } from './DaysReport';
import { PeopleReport } from './PeopleReport';
import { lastMonth, periodIn, problemOf, REPORTS, thisMonth, type Period } from './report-text';
import { useReportFile } from './use-report-file';

const FORMATS: { format: ReportFormat; label: string }[] = [{ format: 'xlsx', label: 'Excel' }, { format: 'csv', label: 'CSV' }, { format: 'pdf', label: 'PDF' }];
const KEPT = ['from', 'to', 'shop', 'search'];

/** The attendance, late and absent reports: one period, one shop or all, and a file of what is on the page. */
export function ReportPage({ report }: { report: Report }) {
  const today = companyToday();
  const [params, setParams] = useSearchParams();
  const [shop, setShop] = useParam('shop', ALL_SHOPS);
  const [typed, setTyped, search] = useSearchBox();
  const shops = useHrShops();
  const file = useReportFile();
  const { title, subtitle } = REPORTS[report];

  const period = periodIn(params, today);
  const problem = problemOf(period);
  const asked = { ...period, shopId: shopIdOf(shop) };
  /** Both days, so that a link still means the same tomorrow. */
  const setPeriod = (next: Period) => setParams((now) => { const all = new URLSearchParams(now); all.set('from', next.from); all.set('to', next.to); return all; });
  // While a year is typed the box already gives days like 0002-01-01.
  const setDay = (which: keyof Period) => (day: string) => { if (/^20\d\d-/.test(day)) setPeriod({ ...period, [which]: day }); };
  const quick = { this: thisMonth(today), last: lastMonth(today) };
  const chosen = (['this', 'last'] as const).find((key) => quick[key].from === period.from && quick[key].to === period.to);

  const kept = new URLSearchParams([...params].filter(([name]) => KEPT.includes(name))).toString();
  const withKept = (to: string) => (kept ? `${to}?${kept}` : to);
  /** The days of one person in another report. Their number is theirs alone, a name may not be. */
  const daysOf = (other: Report, employeeCode: string) => {
    const all = new URLSearchParams({ ...period, search: employeeCode });
    if (shop !== ALL_SHOPS) all.set('shop', shop);
    return `${REPORTS[other].to}?${all.toString()}`;
  };
  const list = { asked, search, onClearSearch: () => setTyped('') };

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Reports', to: report === 'attendance' ? undefined : '/hr/reports' }, ...(report === 'attendance' ? [] : [{ label: REPORTS[report].tab }])]}
        title={title}
        subtitle={subtitle}
        actions={(
          <ActionMenu
            trigger={<Button look="secondary" icon="download" busy={file.exporting && 'Exporting'} disabled={problem !== null}>Export</Button>}
            label="Save as"
            items={FORMATS.map(({ format, label }) => ({ label, icon: 'file', onSelect: () => void file.save(report, { ...asked, search: search || undefined }, format) }))}
          />
        )}
      />
      <TabLinks label="Reports" tabs={Object.values(REPORTS).map(({ tab, to }) => ({ label: tab, to: withKept(to) }))} />
      <div className="flex flex-wrap items-start gap-3">
        <DateField label="From" value={period.from} onChange={setDay('from')} className="w-[200px]" />
        <DateField label="To" value={period.to} onChange={setDay('to')} error={problem ?? undefined} className="w-[200px]" />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <FilterChips<string> label="Period" value={chosen ?? ''} onChange={(key) => setPeriod(quick[key as keyof typeof quick])} options={[{ value: 'this', label: 'This month' }, { value: 'last', label: 'Last month' }]} />
        <ShopField shops={shops} value={shop} onChange={setShop} />
        <TextField type="search" label="Search by name or number" hideLabel leading="search" placeholder="Search name or number" value={typed} onChange={setTyped} className="w-[260px]" />
      </div>
      {shops.isLoadingError && <LoadProblem what="list of shops" error={shops.error} onRetry={() => void shops.refetch()} />}
      {!problem && (report === 'attendance' ? <PeopleReport {...list} daysOf={daysOf} /> : <DaysReport key={report} report={report} {...list} />)}
    </>
  );
}
