import { StyleSheet } from 'react-native';
import { HrAmountRow } from '@/components/hr/HrAmounts';
import { HrList } from '@/components/hr/HrList';
import { HrText } from '@/components/hr/HrParts';
import { HrPayrollGate } from '@/components/hr/HrPayrollGate';
import { Screen } from '@/components/ui';
import { useHrRuns, usePayRights } from '@/hooks/use-hr-payroll';
import { useWholeList } from '@/hooks/use-whole-list';
import { companyToday } from '@/lib/hr/clock';
import { formatDay } from '@/lib/hr/dates';
import { openHrAddress } from '@/lib/hr/open-page';
import type { ListedRun, PaySetup } from '@/lib/hr/pay-types';
import { isLateRun, noTotalText, people, runMarks, runPath, rupees, runStatus, titleOfRun } from '@/lib/hr/payroll-format';

/** The payroll runs, the newest first. */
export default function HrPayrollScreen() {
  return (
    <Screen style={styles.screen}>
      <HrPayrollGate page="runs">{(setup) => <Runs setup={setup} />}</HrPayrollGate>
    </Screen>
  );
}

const idOf = ({ id }: ListedRun) => id;

function Runs({ setup }: { setup: PaySetup | null }) {
  const { isOwner } = usePayRights();
  // Also while the new payroll is switched off, because the runs of before stay. Before its start there are no others.
  const query = useHrRuns(isOwner || !setup || setup.firstMonth !== null ? 'ALL' : 'MONTHLY');
  const list = useWholeList(query, query.data ?? [], idOf);
  return (
    <HrList
      list={list}
      about="the payroll runs"
      part="runs"
      empty={{ icon: 'document-text-outline', title: 'No runs yet', message: 'They are listed here once somebody starts one.' }}
      renderItem={(run) => <RunRow run={run} />}
    />
  );
}

function RunRow({ run }: { run: ListedRun }) {
  const { employeeCount, netTotal, payDue, paid } = run;
  const due = payDue && run.status !== 'PAID' ? `${paid === undefined ? 'Salaries due' : isLateRun(run, companyToday()) ? 'Late. Pay by' : 'Pay by'} ${formatDay(payDue)}` : null;
  return (
    <HrAmountRow
      title={titleOfRun(run)}
      about={[employeeCount !== undefined && people(employeeCount), run.type === 'EXTRA' && run.people?.map(({ name }) => name).join(', ')].filter(Boolean).join(' · ')}
      amount={rupees(netTotal)}
      below="Net"
      statuses={[runStatus(run), ...runMarks(run)]}
      hint="Opens the run"
      onPress={() => openHrAddress(runPath(run))}
    >
      {netTotal === null ? <HrText tone="muted">{noTotalText(run.hiddenSinceCount)}</HrText> : null}
      {due ? <HrText tone="muted">{due}</HrText> : null}
    </HrAmountRow>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
