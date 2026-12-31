import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader, QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useCrmAccess } from '@/features/crm/access';
import { Chips } from '@/features/crm/components/bits';
import { SwitchedOff } from '@/features/crm/components/SwitchedOff';
import { useSetup } from '@/features/crm/hooks';
import { exportReport, useReport, useReportList, type Period } from '@/features/crm/reports/hooks';
import { ReportTable } from '@/features/crm/reports/ReportTable';
import type { ReportInfo } from '@/features/crm/types';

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

/** Sales reports, counted over what this person may see. */
export function CrmReportsPage() {
  const setup = useSetup();
  const off = setup.data?.document.features.dashboard === false;
  const list = useReportList(!off);
  return (
    <AppLayout>
      <PageHeader title="Reports" description="Every number opens the records it was counted from" />
      {off ? <SwitchedOff what="Reports" /> : (
        <QueryState query={list} what="reports" rows={6} cols={3} isEmpty={(data) => data.length === 0} empty={<p className="text-sm text-muted-foreground">No report is shared with you.</p>}>
          {(data) => <Reports list={data} mayExport={setup.data?.document.features.export === true} />}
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
        <div className="mb-3 flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">{chosen.title}</h2>
            <p className="text-sm text-muted-foreground">{chosen.formula}</p>
            {report.data ? <p className="text-xs text-muted-foreground">{report.data.from ? `Days: ${report.data.from} to ${report.data.to}` : `As on ${report.data.asOf}`}</p> : null}
          </div>
          {access.export && mayExport ? <Button type="button" variant="outline" size="sm" onClick={() => void exportReport(chosen.key, period).catch((error: Error) => toast.error(error.message))}>Export</Button> : null}
        </div>
        <QueryState query={report} what="report" rows={4} cols={3} isEmpty={() => false}>{(data) => <ReportTable report={data} period={period} />}</QueryState>
      </Card>
    </div>
  );
}

export default CrmReportsPage;
