import { StyleSheet, View } from 'react-native';
import { HrAmountRow } from '@/components/hr/HrAmounts';
import { HrText } from '@/components/hr/HrParts';
import { HrTickBox } from '@/components/hr/HrRunParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { payslipPath } from '@/lib/hr/hr-pages';
import { netChangeText } from '@/lib/hr/line-text';
import { openHrAddress } from '@/lib/hr/open-page';
import { rupees } from '@/lib/hr/payroll-format';
import { releaseText } from '@/lib/hr/payslip-text';
import type { FullPayslip, FullRun, OldPayslip, OldRun } from '@/lib/hr/run-types';
import { slipInAddress, slipMonth } from '@/lib/hr/run-view';
import { spacing } from '@/theme';

/** One payslip in the list of a run. It opens the payslip. */

const sumsText = ({ gross, deductions }: { gross: string; deductions: string }) => `Gross ${rupees(gross)}, deductions ${rupees(deductions)}`;

export function HrOldSlipRow({ run, slip }: { run: OldRun; slip: OldPayslip }) {
  const { employee, net, lines } = slip;
  return (
    <HrAmountRow title={employee.name} about={employee.employeeCode} amount={rupees(net)} below="Net" hint="Opens the payslip" onPress={() => openHrAddress(payslipPath(run, slip.employeeId))}>
      <HrText tone="muted">{`${sumsText(slip)}. ${lines.length} ${lines.length === 1 ? 'line' : 'lines'}`}</HrText>
    </HrAmountRow>
  );
}

type RowProps = {
  run: FullRun;
  slip: FullPayslip;
  /** What there is to look at is of now, so it says nothing about payslips that are out of date. */
  hasNotes: boolean;
  /** To give out the payslips of some people only. Left out: nothing can be chosen. */
  tick?: { isOn: boolean; disabled: boolean; onChange: (isOn: boolean) => void };
};
export function HrSlipRow({ run, slip, hasNotes, tick }: RowProps) {
  const { employee, net, lastMonthNet, notes = [], release } = slip;
  const month = slipMonth(run.payslips, slip, run.month);
  const given = release ? releaseText(release) : null;
  const row = (
    <HrAmountRow title={employee.name} about={[employee.employeeCode, month].filter(Boolean).join(', ')} amount={rupees(net)} below="Net" hint="Opens the payslip" onPress={() => openHrAddress(payslipPath(run, slipInAddress(run.payslips, slip)))}>
      <HrText tone="muted">{sumsText(slip)}</HrText>
      {lastMonthNet ? <HrText tone="muted">{`Last month ${rupees(lastMonthNet)}. Change: ${netChangeText(net, lastMonthNet)}`}</HrText> : null}
      {given ? <HrText tone="muted">{[given.state, given.more].filter(Boolean).join('. ')}</HrText> : null}
      {hasNotes ? notes.map(({ code, text }) => <HrSheetText key={code + text} tone={code === 'NEGATIVE_NET' ? 'problem' : 'warning'}>{text}</HrSheetText>) : null}
    </HrAmountRow>
  );
  return tick ? (
    <View style={styles.choice}>
      <HrTickBox label={`Release the payslip of ${employee.name}`} {...tick} />
      <View style={styles.row}>{row}</View>
    </View>
  ) : row;
}

const styles = StyleSheet.create({
  choice: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  row: { flex: 1 },
});
