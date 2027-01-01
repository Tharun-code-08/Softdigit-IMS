import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { HrNewPayroll } from '@/components/hr/HrPayrollGate';
import { HrTrial } from '@/components/hr/HrTrial';
import { EmptyState, Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { MONTH } from '@/lib/hr/address';
import { companyToday } from '@/lib/hr/clock';
import { formatMonth } from '@/lib/hr/dates';
import { PAYROLL_PATH } from '@/lib/hr/hr-pages';
import { returnToHrAddress } from '@/lib/hr/open-page';
import { trialMonth, trialMonths } from '@/lib/hr/trial-form';

/** Before the start: one month in the new way beside the present run, for whoever changes payroll. `month`: left out, the last one. */
export default function HrPayrollTrialScreen() {
  return (
    <Screen style={styles.screen}>
      <HrNewPayroll page="trial">{({ firstMonth }) => <Months firstMonth={firstMonth} />}</HrNewPayroll>
    </Screen>
  );
}

function Months({ firstMonth }: { firstMonth: string | null }) {
  const [today] = useState(() => companyToday());
  const { asked, change } = useHrAddress({ month: MONTH });
  // From the first month on the run itself is a draft to look at.
  const months = trialMonths(today, firstMonth);
  const month = trialMonth(asked.month, months, today);
  if (!month) return <EmptyState icon="calendar-outline" title="There is no month to try" message={`The new payroll makes the runs from ${formatMonth(firstMonth ?? '')} on. Each run is a draft to look at first.`} actionLabel="Open payroll" onAction={() => returnToHrAddress(PAYROLL_PATH)} />;
  // What is typed belongs to one month.
  return <HrTrial key={month} month={month} months={months} onMonth={(next) => change({ month: next })} />;
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
