import { useState } from 'react';
import { useEmployeePayslips, type EmployeePayslip, type PayslipVersion } from '@/hooks/use-payslips';
import { formatRegionalDate } from '@/lib/format-money';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatMonth } from '../data/dates';
import { EmptyState, Note } from '../ui/basics';
import { RowMenu, type MenuItem } from '../ui/dialogs';
import { Loaded } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { EmailPayslipDialog } from './EmailPayslipDialog';
import { fileText, TYPES } from './payslip-text';
import { useSavePayslip } from './use-save-payslip';

type Row = PayslipVersion & Pick<EmployeePayslip, 'month' | 'runId' | 'type'>;
const rowsOf = (payslips: EmployeePayslip[]): Row[] => payslips.flatMap(({ versions, month, runId, type }) => versions.map((version) => ({ ...version, month, runId, type })));

function stateOf({ takenBackAt, openedAt, file }: Row): string {
  if (takenBackAt) return `Taken back on ${formatRegionalDate(takenBackAt)}`;
  return fileText(file) ?? (openedAt ? `Opened in the app on ${formatRegionalDate(openedAt)}` : 'Not opened in the app yet');
}

/** The tab "Payslips" of one employee: every payslip the person was given, the newest month first. */
export function PayslipsTab({ employee }: { employee: { id: string; name: string; employeeCode: string } }) {
  const user = useAuthStore((s) => s.user);
  const payslips = useEmployeePayslips(employee.id);
  const { saveOne } = useSavePayslip();
  const [mailing, setMailing] = useState<Row | null>(null);
  const mayDownload = hasPermission(user, 'employee:private');
  const mayEmail = mayDownload && hasPermission(user, 'payroll:manage');

  const menuOf = (row: Row): MenuItem[] => {
    const asked = { payslipId: row.payslipId, version: row.version };
    const about = { month: row.month, employeeCode: employee.employeeCode };
    return [
      { label: 'Download PDF', icon: 'download', onSelect: () => void saveOne(about, asked) },
      { label: 'Download with lines to sign', icon: 'edit', onSelect: () => void saveOne(about, { ...asked, signatures: 'true' }) },
      ...(mayEmail && !row.takenBackAt ? [{ label: 'Send by email', icon: 'file' as const, onSelect: () => setMailing(row) }] : []),
    ];
  };
  const columns: Column<Row>[] = [
    { key: 'month', header: 'Month', cell: ({ month, type }) => <span className="hr-sub-strong">{[formatMonth(month), TYPES[type]].filter(Boolean).join(', ')}</span> },
    { key: 'version', header: 'Version', width: 80, right: true, cell: ({ version }) => version },
    { key: 'released', header: 'Released', width: 180, cell: ({ releasedAt, releasedBy }) => <>{formatRegionalDate(releasedAt)}<span className="hr-foot block text-hr-muted">{releasedBy}</span></> },
    { key: 'state', header: 'State', width: 260, cell: stateOf },
    ...(mayDownload ? [{
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 60, right: true,
      cell: (row: Row) => row.file === 'READY' && <RowMenu name={`${formatMonth(row.month)}, version ${row.version}`} items={menuOf(row)} />,
    }] : []),
  ];
  return (
    <div className="flex flex-col gap-5">
      <Loaded query={payslips}>
        {({ payslips: all }) => (all.length === 0
          ? <EmptyState icon="file" title="No payslips yet" body="A payslip shows here once it is released in an approved run of the new payroll." />
          : (
            <>
              <DataTable caption={`Payslips of ${employee.name}`} columns={columns} rows={rowsOf(all)} rowKey={({ runId, month, version }) => `${runId}:${month}:${version}`} />
              <Note icon="shield">Each download and each email is recorded in the change history.</Note>
            </>
          ))}
      </Loaded>
      {mailing && <EmailPayslipDialog payslipId={mailing.payslipId} month={mailing.month} employee={employee} onClose={() => setMailing(null)} />}
    </div>
  );
}
