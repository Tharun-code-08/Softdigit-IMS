import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { FilterChips } from '@/components/FilterChips';
import { HrAmountRow } from '@/components/hr/HrAmounts';
import { HrList } from '@/components/hr/HrList';
import { HrText } from '@/components/hr/HrParts';
import { HrPayrollGate } from '@/components/hr/HrPayrollGate';
import { HrStartRunSheet } from '@/components/hr/HrRunStart';
import { Button, Screen } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrRuns, usePayRights } from '@/hooks/use-hr-payroll';
import { useWholeList } from '@/hooks/use-whole-list';
import { openHrAddress } from '@/lib/hr/open-page';
import type { ListedRun, PaySetup } from '@/lib/hr/pay-types';
import { noTotalText, people, runMarks, runPath, rupees, runStatus, titleOfRun } from '@/lib/hr/payroll-format';
import { dueInList, RUN_SHOWS, runChips, runPeopleText, shownRuns } from '@/lib/hr/run-view';

/** The payroll runs, the newest first: of each month, and beside them leaver and extra runs, and for the Owner their own. */
export default function HrPayrollScreen() {
  return (
    <Screen style={styles.screen}>
      <HrPayrollGate page="runs">{(setup) => <Runs setup={setup} />}</HrPayrollGate>
    </Screen>
  );
}

const idOf = ({ id }: ListedRun) => id;

function Runs({ setup }: { setup: PaySetup | null }) {
  const { isOwner, changes } = usePayRights();
  const { holds } = useHrRights();
  const [isStarting, setStarting] = useState(false);
  const { asked, change, isFiltered, showAll } = useHrAddress({ show: RUN_SHOWS });
  // Also while the new payroll is switched off, because the runs of before stay. Before its start there are no others.
  const query = useHrRuns(isOwner || !setup || setup.firstMonth !== null ? 'ALL' : 'MONTHLY');
  const runs = query.data ?? [];
  const list = useWholeList(query, shownRuns(runs, asked.show), idOf);
  const chips = runChips(runs, asked.show);
  const start = () => setStarting(true);
  return (
    <>
      <HrList
        list={list}
        about="the payroll runs"
        part={JSON.stringify(asked)}
        isFiltered={isFiltered}
        onShowAll={showAll}
        empty={{ icon: 'document-text-outline', title: 'No runs yet', message: changes ? 'Start your first run for a month.' : 'They are listed here once somebody starts one.', ...(changes ? { actionLabel: 'Start a run', onAction: start } : {}) }}
        header={changes && !isFiltered ? <Button label="Start a run" icon="add" variant="secondary" size="sm" onPress={start} /> : undefined}
        renderItem={(run) => <RunRow run={run} />}
      >
        {chips.length > 0 ? <FilterChips value={asked.show ?? ''} onChange={(next) => change({ show: next })} options={chips} keepsChosenInView /> : null}
      </HrList>
      {isStarting && changes ? <HrStartRunSheet runs={runs} firstMonth={setup?.firstMonth ?? null} isOwner={isOwner} maySeePeople={holds('employee:read')} onClose={() => setStarting(false)} /> : null}
    </>
  );
}

function RunRow({ run }: { run: ListedRun }) {
  const { type, employeeCount, grossTotal, netTotal } = run;
  const due = dueInList(run);
  return (
    <HrAmountRow
      title={titleOfRun(run)}
      about={[employeeCount !== undefined && people(employeeCount), type === 'EXTRA' && runPeopleText(run.people ?? [])].filter(Boolean).join(' · ')}
      amount={rupees(netTotal)}
      below="Net"
      statuses={[runStatus(run), ...runMarks(run)]}
      hint="Opens the run"
      onPress={() => openHrAddress(runPath(run))}
    >
      {netTotal === null ? <HrText tone="muted">{noTotalText(run.hiddenSinceCount)}</HrText> : <HrText tone="muted">{`Gross ${rupees(grossTotal)}`}</HrText>}
      {due ? <HrText tone="muted">{due}</HrText> : null}
    </HrAmountRow>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
