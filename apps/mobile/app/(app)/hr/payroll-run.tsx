import { StyleSheet } from 'react-native';
import { useIsFocused } from 'expo-router';
import { HrFullRun } from '@/components/hr/HrFullRun';
import { HrOldRun } from '@/components/hr/HrOldRun';
import { HrPayrollGate } from '@/components/hr/HrPayrollGate';
import { HrPersonInputs } from '@/components/hr/HrPersonInputs';
import { HrRunLoaded } from '@/components/hr/HrRunLoaded';
import { EmptyState, Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { ID, MONTH } from '@/lib/hr/address';
import { RUN_PARTS } from '@/lib/hr/payroll-format';
import { isFullRun } from '@/lib/hr/run-types';

/**
 * One payroll run, of the payroll of before or of the new one. `id`: a month, which is the monthly run of HR, or the id of a run. In the part Inputs
 * `of` is the month, where the run pays several, and with a `person` it is the page of what is typed for them.
 */
export default function HrPayrollRunScreen() {
  const isInFront = useIsFocused();
  const { asked, change } = useHrAddress({ id: ID, part: RUN_PARTS, person: ID, of: MONTH, search: 'search' });
  const { id, part, person, of, search = '' } = asked;
  return (
    <Screen style={styles.screen}>
      <HrPayrollGate page="run">
        {(setup) => (id ? (
          <HrRunLoaded address={id} isInFront={isInFront}>
            {(run, isFresh) => {
              if (!isFullRun(run)) return <HrOldRun run={run} isFresh={isFresh} />;
              // While the new payroll is switched off, what was typed is closed.
              if (person && part === 'Inputs' && setup) return <HrPersonInputs run={run} employeeId={person} of={of} search={search} isInFront={isInFront} onNext={(next) => change({ person: next })} />;
              // As on the website nobody stays open when another part is chosen: in Inputs the same word in the address opens their page.
              return <HrFullRun run={run} isFresh={isFresh} isInFront={isInFront} isOff={setup === null} part={part} onPart={(next) => change({ part: next, person: '' })} of={of} onMonth={(next) => change({ of: next })} />;
            }}
          </HrRunLoaded>
        ) : <EmptyState icon="document-text-outline" message="This link does not name a run. Open the run from Payroll." />)}
      </HrPayrollGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
