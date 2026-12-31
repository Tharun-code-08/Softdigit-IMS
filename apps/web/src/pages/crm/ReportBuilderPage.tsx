import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader, QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { useCrmAccess } from '@/features/crm/access';
import { downloadReport, useRemoveReport, useSaved, useWorked } from '@/features/crm/builder/hooks';
import { ReportForm } from '@/features/crm/builder/ReportForm';
import type { Format, SavedReport } from '@/features/crm/builder/types';
import { WorkedTable } from '@/features/crm/builder/WorkedTable';
import { Chips, Panel } from '@/features/crm/components/bits';
import { SwitchedOff } from '@/features/crm/components/SwitchedOff';
import { useSetup } from '@/features/crm/hooks';
import { getApiErrorMessage } from '@/lib/api-error';

const FILES: { format: Format; label: string }[] = [{ format: 'xlsx', label: 'Excel' }, { format: 'csv', label: 'CSV' }, { format: 'pdf', label: 'PDF' }];

/** Reports the company built for itself. */
export function ReportBuilderPage() {
  const setup = useSetup();
  const features = setup.data?.document.features;
  const off = features !== undefined && !features.reportBuilder;
  const list = useSaved(false, features?.reportBuilder === true);
  return (
    <AppLayout>
      <PageHeader title="Your reports" description="Reports you put together. Everyone sees only what they may see." />
      {off ? <SwitchedOff what="The report builder" /> : (
        <QueryState query={list} what="reports" rows={5} cols={3} isEmpty={() => false}>
          {(reports) => <Builder reports={reports} deals={features?.deals === true} mayExport={features?.export === true} />}
        </QueryState>
      )}
    </AppLayout>
  );
}

function Builder({ reports, deals, mayExport }: { reports: SavedReport[]; deals: boolean; mayExport: boolean }) {
  const access = useCrmAccess();
  const [params, setParams] = useSearchParams();
  /** null: looking; 'new' or an id: writing that one. */
  const [editing, setEditing] = useState<string | null>(null);
  const chosen = reports.find((one) => one.id === params.get('report')) ?? reports[0];
  const exports = access.export && mayExport;
  const show = (id?: string) => { setEditing(null); if (id) setParams({ report: id }, { replace: true }); };

  if (editing) return <ReportForm key={editing} report={editing === 'new' ? null : (reports.find((one) => one.id === editing) ?? null)} deals={deals} maySchedule={exports} onDone={show} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {reports.length > 0 ? <Chips quiet label="Report" options={reports.map((one) => ({ value: one.id, label: one.name }))} value={chosen!.id} onChange={(id) => setParams({ report: id }, { replace: true })} /> : null}
        {access.manage ? <Button type="button" size="sm" className="ml-auto" onClick={() => setEditing('new')}>New report</Button> : null}
      </div>
      {chosen ? <Shown key={chosen.id} report={chosen} exports={exports} mayChange={access.manage && chosen.mayChange && chosen.definition !== undefined} onEdit={() => setEditing(chosen.id)} /> : <p className="text-sm text-muted-foreground">No report yet.</p>}
    </div>
  );
}

function Shown({ report, exports, mayChange, onEdit }: { report: SavedReport; exports: boolean; mayChange: boolean; onEdit: () => void }) {
  const worked = useWorked(report.id);
  const remove = useRemoveReport();
  const [asking, setAsking] = useState(false);
  const failed = (error: unknown, fallback: string) => toast.error(getApiErrorMessage(error, fallback));
  return (
    <Panel title={report.name} action={(
      <div className="flex flex-wrap gap-2">
        {exports ? FILES.map(({ format, label }) => <Button key={format} type="button" size="sm" variant="outline" onClick={() => void downloadReport(report, format).catch((error: Error) => toast.error(error.message))}>{label}</Button>) : null}
        {mayChange ? <Button type="button" size="sm" variant="ghost" onClick={onEdit}>Change</Button> : null}
        {mayChange && !asking ? <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(true)}>Delete</Button> : null}
        {asking ? (
          <>
            <Button type="button" size="sm" variant="destructive" loading={remove.isPending} onClick={() => remove.mutate(report.id, { onSuccess: () => toast.success('Report deleted'), onError: (error) => failed(error, 'Could not delete it') })}>Delete this report</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(false)}>Keep it</Button>
          </>
        ) : null}
      </div>
    )}>
      {report.schedule ? <p className="mb-2 text-xs text-muted-foreground">Emailed every {report.schedule.every}. {report.lastSendNote ?? 'Not sent yet.'}</p> : null}
      <QueryState query={worked} what="report" rows={5} cols={3} isEmpty={() => false}>{(data) => <WorkedTable worked={data} />}</QueryState>
    </Panel>
  );
}

export default ReportBuilderPage;
