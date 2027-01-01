import { useState } from 'react';
import { useIsFocused } from 'expo-router';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrEmailPayslipSheet } from '@/components/hr/HrEmailPayslipSheet';
import { HrBankWaits } from '@/components/hr/HrEmployeeBank';
import { HrEmployeeHead } from '@/components/hr/HrEmployeePage';
import { HrFoldedRow } from '@/components/hr/HrList';
import { HrLocked, HrNoScreenshots, HrNotUpToDate, HrText } from '@/components/hr/HrParts';
import { Button, EmptyState } from '@/components/ui';
import { usePayRights, usePaySetup } from '@/hooks/use-hr-payroll';
import { useEmployeePayslips, usePayslipFiles } from '@/hooks/use-hr-payslips';
import { getApiErrorMessage } from '@/lib/api-error';
import { PAY_HIDDEN_NOTE } from '@/lib/hr/employee-record';
import type { Employee } from '@/lib/hr/employee-types';
import { isHiddenNow } from '@/lib/hr/pay-hidden';
import { PAYSLIP_WORDS, payslipRowId, payslipRows, payslipState, payslipSteps, payslipTitle, releasedText, type PayslipRow } from '@/lib/hr/person-payslips';
import { isPayrollOff } from '@/lib/hr/switched-off';

const OFF = <EmptyState icon="document-text-outline" title="The new payroll is not switched on" message="Payslips that were given out stand here once it is switched on for your company." />;

/** Every payslip that one person was given, the newest month first, with its PDF and a way to send it. The website's payslips/PayslipsTab. */
export function HrEmployeePayslips({ employee }: { employee: Employee }) {
  const { sees } = usePayRights().of(employee);
  const { data: setup, isError, error, refetch } = usePaySetup('', sees);
  return (
    <>
      <HrNoScreenshots />
      <HrEmployeeHead employee={employee} isLink />
      {!sees ? <HrLocked>{PAY_HIDDEN_NOTE}</HrLocked>
        : setup === undefined ? (isError ? <ErrorState message={getApiErrorMessage(error, 'Could not load payroll.')} onRetry={() => void refetch()} /> : <DetailSkeleton />)
          : setup ? <><HrBankWaits employee={employee} /><Payslips employee={employee} /></> : OFF}
    </>
  );
}

function Payslips({ employee }: { employee: Employee }) {
  const { takesFiles, changes } = usePayRights();
  // While a PDF is being made the list is read every few seconds, and not behind another page.
  const query = useEmployeePayslips(employee.id, useIsFocused());
  const { busy, sharePayslip, openPayslip } = usePayslipFiles();
  const [mailing, setMailing] = useState<PayslipRow | null>(null);

  if (isHiddenNow(query.error)) return <HrLocked>{PAY_HIDDEN_NOTE}</HrLocked>;
  if (query.isError && isPayrollOff(query.error)) return OFF;
  const { data } = query;
  if (!data) return query.isError ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load the payslips.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />;
  const rows = payslipRows(data.payslips);
  if (rows.length === 0) return <EmptyState icon="document-text-outline" title={PAYSLIP_WORDS.none} message={PAYSLIP_WORDS.noneYet} />;
  return (
    <>
      <HrNotUpToDate query={query} />
      {rows.map((row) => {
        const { payslipId, version, month } = row;
        const { hasFile, canEmail } = payslipSteps(row, { takesFiles, mayEmail: changes });
        const asked = { payslipId, version, month, employeeCode: employee.employeeCode };
        const about = `${payslipTitle(row)}, version ${version}`;
        const button = (label: string, onPress: () => void) => <Button label={label} variant="secondary" size="sm" fullWidth={false} disabled={busy} accessibilityLabel={`${label}: ${about}`} onPress={onPress} />;
        return (
          <HrFoldedRow key={payslipRowId(row)} title={payslipTitle(row)} text={payslipState(row)} facts={[{ label: 'Version', value: version }, { label: 'Released', value: releasedText(row) }]}>
            {hasFile ? (
              <>
                {button('Open PDF', () => void openPayslip(asked))}
                {button('Share PDF', () => void sharePayslip(asked))}
                {button('Share with lines to sign', () => void sharePayslip(asked, true))}
                {canEmail ? button('Send by email', () => setMailing(row)) : null}
              </>
            ) : null}
          </HrFoldedRow>
        );
      })}
      {takesFiles ? <HrText tone="muted">{PAYSLIP_WORDS.recorded}</HrText> : null}
      {mailing ? <HrEmailPayslipSheet payslipId={mailing.payslipId} month={mailing.month} employee={employee} onClose={() => setMailing(null)} /> : null}
    </>
  );
}
