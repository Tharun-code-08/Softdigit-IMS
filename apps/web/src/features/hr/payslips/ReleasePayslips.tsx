import { useState } from 'react';
import type { FullRun } from '@/hooks/use-payroll';
import { useReleasePayslips, useRunWhileMaking } from '@/hooks/use-payslips';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatMonth } from '../data/dates';
import { markInName, monthOf, people } from '../payroll/payroll-format';
import { Banner, Button, Card } from '../ui/basics';
import { Confirm, RowMenu, type MenuItem } from '../ui/dialogs';
import { DataTable, Pagination, PersonCell, usePages, type Column } from '../ui/table';
import { EmailPayslipDialog } from './EmailPayslipDialog';
import { releaseText } from './payslip-text';
import { useSavePayslip } from './use-save-payslip';

type FullPayslip = FullRun['payslips'][number];
const NOT_GIVEN = { released: null, version: 0, file: null, opened: null };
const releaseOf = ({ release }: FullPayslip) => release ?? NOT_GIVEN;

/** The payslips of an approved run: which ones the people have, and giving out the others. */
export function ReleasePayslips({ run, payslips, amounts, monthText = () => '', onOpen }: { run: FullRun; payslips: FullPayslip[]; /** As in a run that is not approved yet. */ amounts: Column<FullPayslip>[]; /** Empty where the month needs no word. */ monthText?: (payslip: FullPayslip) => string; onOpen: (payslip: FullPayslip) => void }) {
  const user = useAuthStore((s) => s.user);
  const release = useReleasePayslips(run.id);
  const { saving, saveOne, saveAll } = useSavePayslip();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const [mailing, setMailing] = useState<FullPayslip | null>(null);
  const month = monthOf(run);
  const mayRelease = !!run.actions?.includes('release');
  // The PDF has the whole PF and ESI number.
  const mayDownload = hasPermission(user, 'employee:private');
  const mayEmail = mayDownload && hasPermission(user, 'payroll:manage');

  const isOut = (payslip: FullPayslip) => releaseOf(payslip).released !== null;
  const isReady = (payslip: FullPayslip) => releaseOf(payslip).file === 'READY';
  const isMaking = (payslip: FullPayslip) => releaseOf(payslip).file === 'MAKING';
  const out = payslips.filter(isOut);
  const open = payslips.filter((payslip) => !isOut(payslip));
  const chosen = open.filter(({ id }) => picked.has(id));
  const toRelease = chosen.length ? chosen : open;
  const ready = out.filter(isReady).length;
  const releasedPeople = new Set(toRelease.map(({ employeeId }) => employeeId)).size;
  const isOfRun = toRelease.every((payslip) => (payslip.month ?? month) === month);
  useRunWhileMaking(run.id, out.some(isMaking));

  /** The server gives out all payslips of a person together, so they are chosen together. */
  function onPick(next: ReadonlySet<string>) {
    const isNew = ({ id }: FullPayslip) => next.has(id) && !picked.has(id);
    const [added, touched] = [new Set(open.filter(isNew).map(({ employeeId }) => employeeId)), new Set(open.filter(({ id }) => next.has(id) !== picked.has(id)).map(({ employeeId }) => employeeId))];
    setPicked(new Set(open.filter(({ id, employeeId }) => (touched.has(employeeId) ? added.has(employeeId) : next.has(id))).map(({ id }) => id)));
  }

  async function onRelease() {
    try {
      const { released } = await release.mutateAsync(chosen.length ? [...new Set(chosen.map(({ employeeId }) => employeeId))] : undefined);
      showActionSuccess({ message: `${released} ${released === 1 ? 'payslip' : 'payslips'} released` });
      setPicked(new Set());
      setAsking(false);
    } catch {
      // The window says it.
    }
  }

  const menuOf = (payslip: FullPayslip): MenuItem[] => {
    const about = { month: payslip.month ?? month, employeeCode: payslip.employee.employeeCode };
    return [
      { label: 'Download PDF', icon: 'download', onSelect: () => void saveOne(about, { payslipId: payslip.id }) },
      { label: 'Download with lines to sign', icon: 'edit', onSelect: () => void saveOne(about, { payslipId: payslip.id, signatures: 'true' }) },
      ...(mayEmail ? [{ label: 'Send by email', icon: 'file' as const, onSelect: () => setMailing(payslip) }] : []),
    ];
  };
  const columns: Column<FullPayslip>[] = [
    { key: 'name', header: 'Employee', cell: (payslip) => <PersonCell name={payslip.employee.name} sub={[payslip.employee.employeeCode, monthText(payslip)].filter(Boolean).join(', ')} onOpen={() => onOpen(payslip)} /> },
    ...amounts,
    {
      key: 'payslip', header: 'Payslip', width: 260,
      cell: (payslip) => {
        const { state, more } = releaseText(releaseOf(payslip));
        return <>{state}{more && <span className="hr-foot block text-hr-muted">{more}</span>}</>;
      },
    },
    ...(mayDownload ? [{ key: 'actions', header: <span className="sr-only">Actions</span>, width: 60, right: true, cell: (payslip: FullPayslip) => isReady(payslip) && <RowMenu name={payslip.employee.name} items={menuOf(payslip)} /> }] : []),
  ];
  const pager = usePages(payslips, columns, '', 25);
  const nameOf = new Map(payslips.map((payslip) => [payslip.id, [payslip.employee.name, monthText(payslip)].filter(Boolean).join(', ')]));

  return (
    <>
      <Card aria-label="Release" className="flex flex-wrap items-center gap-3 p-5">
        <div className="min-w-0 flex-1">
          <h2 className="hr-headline">{out.length === payslips.length ? 'All payslips are released' : `${out.length} of ${payslips.length} payslips are released`}</h2>
          <p className="hr-sub mt-1 text-hr-muted">Nobody sees a payslip before it is released. It is due on the day of the payment at the latest.</p>
        </div>
        {mayDownload && out.length > 0 && <Button look="secondary" icon="download" disabled={!ready || out.some(isMaking)} busy={saving && 'Downloading'} onClick={() => void saveAll({ month, mark: markInName(run, user?.role === 'OWNER'), runId: run.id })}>{ready && ready < out.length && !out.some(isMaking) ? `Download ${ready} of ${out.length}` : 'Download all'}</Button>}
        {mayRelease && open.length > 0 && <Button onClick={() => { release.reset(); setAsking(true); }}>{chosen.length ? `Release ${chosen.length}` : 'Release all'}</Button>}
      </Card>
      <DataTable
        caption={`Payslips for ${formatMonth(month)}`}
        columns={columns}
        rows={pager.rows}
        rowKey={({ id }) => id}
        onOpen={onOpen}
        selection={mayRelease && open.length > 0 ? { keys: picked, onChange: onPick, labelOf: (id) => nameOf.get(id) ?? '', canSelect: (id) => open.some((payslip) => payslip.id === id), allLabel: 'Choose all that are not released' } : undefined}
      >
        {payslips.length > 8 && <Pagination pager={pager} />}
      </DataTable>
      {asking && (
        <Confirm title={`Release the payslips of ${people(releasedPeople)}?`} confirmLabel="Release" busyLabel="Releasing" busy={release.isPending} onClose={() => setAsking(false)} onConfirm={() => void onRelease()}>
          <p className="hr-body">{isOfRun ? `They see their payslip for ${formatMonth(month)} in the HR app as soon as its PDF is made.` : 'They see their payslips in the HR app as soon as the PDFs are made, also those for an earlier month.'} When the run is sent back, the payslips are taken back too.</p>
          {release.isError && <Banner tone="danger" title="The payslips were not released" message={getApiErrorMessage(release.error, 'Try again.')} />}
        </Confirm>
      )}
      {mailing && <EmailPayslipDialog payslipId={mailing.id} month={mailing.month ?? month} employee={mailing.employee} onClose={() => setMailing(null)} />}
    </>
  );
}
