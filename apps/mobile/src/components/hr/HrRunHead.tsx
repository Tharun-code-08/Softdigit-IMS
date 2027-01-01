import { StyleSheet, Text, View } from 'react-native';
import { HrTotals } from '@/components/hr/HrAmounts';
import { HrLocked, HrStatuses, HrText } from '@/components/hr/HrParts';
import { HrRunNotices } from '@/components/hr/HrRunParts';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { booksAfter } from '@/lib/hr/check-text';
import { noTotalText, people, rupees, runMarks, runStatus, titleOfRun } from '@/lib/hr/payroll-format';
import { isFullRun, type PayrollRun } from '@/lib/hr/run-types';
import { dueText, type RunNotice } from '@/lib/hr/run-view';
import { colors, spacing, typography } from '@/theme';

/** Which run it is and how far. It stands over every part of it. */
export function HrRunHead({ run, notices }: { run: PayrollRun; notices: readonly RunNotice[] }) {
  const { readOnly } = usePayRights();
  const full = isFullRun(run) ? run : null;
  const due = full ? dueText(full) : null;
  const inBooks = booksAfter(run.status === 'APPROVED' || run.status === 'PAID' ? full?.books : undefined);
  return (
    <View style={styles.head}>
      <View style={styles.names}>
        <Text style={styles.title} accessibilityRole="header">{titleOfRun(run)}</Text>
        <HrStatuses statuses={[runStatus(run), ...runMarks(run)]} />
        {due ? <HrText tone="muted">{due}</HrText> : null}
        {inBooks ? <HrText tone="muted">{inBooks}</HrText> : null}
      </View>
      {readOnly ? <HrLocked>Your workspace is read-only, so nothing about this run can be changed.</HrLocked> : null}
      <HrRunNotices notices={notices} />
    </View>
  );
}

/** What a run comes to. Without a total it says why. */
export function HrRunTotals({ run }: { run: PayrollRun }) {
  const { grossTotal, deductionsTotal, netTotal, employeeCount, hiddenSinceCount, status, payslips = [] } = run;
  const isFull = isFullRun(run);
  if (payslips.length === 0) return null;
  const isCounted = isFull && employeeCount !== undefined && employeeCount !== payslips.length;
  return (
    <>
      <HrTotals
        totals={[
          { label: 'Staff', value: employeeCount ?? payslips.length, caption: isCounted ? 'people' : 'payslips' },
          { label: 'Gross', value: rupees(grossTotal), caption: 'earnings' },
          { label: 'Deductions', value: rupees(deductionsTotal), caption: 'taken off' },
          { label: 'Net', value: rupees(netTotal), caption: isFull ? 'after deductions' : status === 'PAID' ? 'paid' : 'to pay' },
        ]}
      />
      {netTotal === null ? <HrLocked>{noTotalText(hiddenSinceCount)}</HrLocked> : null}
    </>
  );
}
/** The same in one line, over the check. */
export function HrRunSum({ run }: { run: PayrollRun }) {
  const { employeeCount, netTotal, hiddenSinceCount, payslips = [] } = run;
  if (payslips.length === 0) return null;
  return <HrText>{netTotal === null ? noTotalText(hiddenSinceCount) : `${people(employeeCount ?? payslips.length)}, ${rupees(netTotal)} net.`}</HrText>;
}

const styles = StyleSheet.create({
  head: { gap: spacing.md },
  names: { gap: spacing.xs },
  title: { fontSize: typography.size.xl, fontWeight: '700', color: colors.text },
});
