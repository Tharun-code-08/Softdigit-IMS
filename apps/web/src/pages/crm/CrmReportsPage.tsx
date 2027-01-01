import { lazy, Suspense, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader, QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useCrmAccess } from '@/features/crm/access';
import { OwnReports } from '@/features/crm/builder/OwnReports';
import { Chips } from '@/features/crm/components/bits';
import { SwitchedOff } from '@/features/crm/components/SwitchedOff';
import { useSetup } from '@/features/crm/hooks';
import { exportReport, useReport, useReportList, type Period } from '@/features/crm/reports/hooks';
import { HowCounted, ReportTable } from '@/features/crm/reports/ReportTable';
import type { Dataset } from '@/features/crm/builder/types';
import type { ReportInfo } from '@/features/crm/types';

const Insights = lazy(() => import('@/features/crm/insights/Insights'));
const TargetsEditor = lazy(() => import('@/features/crm/targets/TargetsEditor'));
const PERIODS = [{ value: 'month', label: 'This month' }, { value: 'last', label: 'Last month' }, { value: 'three', label: 'Last 3 months' }, { value: 'year', label: 'Since April' }] as const;
type PeriodKey = (typeof PERIODS)[number]['value'];

const day = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

function periodOf(key: PeriodKey): Period {
  const now = new Date();
  const [year, month] = [now.getFullYear(), now.getMonth()];
  if (key === 'last') return { from: day(new Date(year, month - 1, 1)), to: day(new Date(year, month, 0)) };
  if (key === 'three') return { from: day(new Date(year, month - 2, 1)) };
  if (key === 'year') return { from: day(new Date(month >= 3 ? year : year - 1, 3, 1)) };
  return {};
}

/** Sales reports, counted over what this person may see, and beside them the company's own where it builds them. */
export function CrmReportsPage() {
  const setup = useSetup();
  const features = setup.data?.document.features;
  const [params, setParams] = useSearchParams();
  const fixed = features?.dashboard !== false;
  const builder = features?.reportBuilder === true;
  const access = useCrmAccess();
  const estimates = features?.insights === true && access.manage;
  const views = [...(fixed ? [{ value: 'sales', label: 'Sales reports' }] : []), ...(builder ? [{ value: 'own', label: 'Your own reports' }] : []), ...(fixed && access.manage ? [{ value: 'targets', label: 'Targets' }] : []), ...(estimates ? [{ value: 'estimates', label: 'Estimates' }] : [])];
  const view = views.find((one) => one.value === params.get('view'))?.value ?? views[0]?.value ?? 'none';
  const own = view === 'own';
  const datasets: Dataset[] = ['leads', ...(features?.deals ? ['deals', 'leads_deals'] as const : []), 'calls', 'tasks', ...(features?.campaigns && access.manage && access.customers ? ['campaigns'] as const : []), ...(features?.care && access.customers ? ['complaints'] as const : [])];
  const list = useReportList(view === 'sales');
  return (
    <AppLayout>
      <PageHeader title="Reports" description={own ? 'Reports you put together. Everyone sees only what they may see.' : view === 'estimates' ? 'What the past suggests, and how good that was so far' : view === 'targets' ? 'What each person is to reach in a month' : 'Every number opens the records it was counted from'} />
      {views.length > 1 ? (
        <Chips quiet className="mb-3" label="Kind of report" options={views} value={view}
          onChange={(value) => setParams(value === 'sales' ? {} : { view: value }, { replace: true })} />
      ) : null}
      {own ? <OwnReports datasets={datasets} mayExport={features?.export === true} /> : view === 'estimates' || view === 'targets' ? <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading…</p>}>{view === 'targets' ? <TargetsEditor deals={features?.deals === true} /> : <Insights />}</Suspense> : view === 'none' ? <SwitchedOff what="Reports" /> : (
        <QueryState query={list} what="reports" rows={6} cols={3} isEmpty={(data) => data.length === 0} empty={<p className="text-sm text-muted-foreground">No report is shared with you.</p>}>
          {(data) => <Reports list={data} mayExport={features?.export === true} />}
        </QueryState>
      )}
    </AppLayout>
  );
}

function Reports({ list, mayExport }: { list: ReportInfo[]; mayExport: boolean }) {
  const access = useCrmAccess();
  const [params, setParams] = useSearchParams();
  const [periodKey, setPeriodKey] = useState<PeriodKey>('month');
  const chosen = list.find((one) => one.key === params.get('report')) ?? list[0]!;
  const period = chosen.periodic ? periodOf(periodKey) : {};
  const report = useReport(chosen.key, period);
  return (
    <div className="space-y-4">
      <Chips quiet label="Report" options={list.map((one) => ({ value: one.key, label: one.title }))} value={chosen.key} onChange={(key) => setParams({ report: key }, { replace: true })} />
      {chosen.periodic ? <Chips quiet label="Days" options={PERIODS} value={periodKey} onChange={setPeriodKey} /> : null}
      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <h2 className="min-w-0 flex-1 font-semibold">{chosen.title}</h2>
          {access.export && mayExport ? <Button type="button" variant="outline" size="sm" onClick={() => void exportReport(chosen.key, period).catch((error: Error) => toast.error(error.message))}>Export</Button> : null}
        </div>
        <QueryState query={report} what="report" rows={4} cols={3} isEmpty={() => false}>{(data) => <><HowCounted report={data} /><ReportTable report={data} /></>}</QueryState>
      </Card>
    </div>
  );
}

export default CrmReportsPage;
