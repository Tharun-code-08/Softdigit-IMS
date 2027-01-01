import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { HrMonthField } from '@/components/hr/HrSteppers';
import { Button } from '@/components/ui';
import { useStartMonth } from '@/hooks/use-hr-run-start';
import { companyToday } from '@/lib/hr/clock';
import { formatMonth } from '@/lib/hr/dates';
import { extraRunPage, PAYROLL_PATH } from '@/lib/hr/hr-pages';
import { openHrAddress } from '@/lib/hr/open-page';
import type { ListedRun } from '@/lib/hr/pay-types';
import { runPath } from '@/lib/hr/payroll-format';
import { runByIdPath, runOfMonth, startMonths } from '@/lib/hr/run-start';
import { spacing } from '@/theme';

/** Starting a run. The website's StartRun of payroll/RunsPage, and its OwnRunButton. */

type Props = {
  /** Every run that is known, with those of the Owner for the Owner. */
  runs: readonly ListedRun[];
  /** The first month of the new payroll. Null before its start, and without it: then there are only the runs of a month. */
  firstMonth: string | null;
  isOwner: boolean;
  /** Whoever may see the employees can choose some of them for an extra run. */
  maySeePeople: boolean;
  onClose: () => void;
};
/** A run for a month, and beside it one for somebody who leaves or for some people. One that is there already is opened instead. */
export function HrStartRunSheet({ runs, firstMonth, isOwner, maySeePeople, onClose }: Props) {
  const [today] = useState(() => companyToday());
  const [month, setMonth] = useState(today.slice(0, 7));
  const { start, isBusy, problem, existing, forget } = useStartMonth(onClose);
  const { min, max } = startMonths(today);
  const ofHr = runOfMonth(runs, month, false);
  const own = runOfMonth(runs, month, true);
  // Their own runs begin with the new payroll.
  const hasOwn = isOwner && firstMonth !== null && month >= firstMonth;
  function open(go: () => void) {
    onClose();
    go();
  }
  const openRun = (run: ListedRun) => open(() => openHrAddress(runPath(run)));
  return (
    <HrSheet title="Start a run" busy={isBusy} endIsNew={problem} onClose={onClose} footer={<Button label="Go back" variant="secondary" size="sm" disabled={isBusy} onPress={onClose} />}>
      <HrSheetText>{firstMonth ? 'One monthly run for each month, and leaver and extra runs beside them.' : 'One run for each month.'}</HrSheetText>
      <HrMonthField
        value={month}
        min={min}
        max={max}
        onChange={(next) => {
          forget();
          setMonth(next);
        }}
      />
      {ofHr ? <Button label="Open this run" variant="secondary" disabled={isBusy} onPress={() => openRun(ofHr)} /> : <Button label="Start a run" loading={isBusy} accessibilityLabel={`Start a run for ${formatMonth(month)}`} onPress={() => void start(month, false)} />}
      {hasOwn ? (own ? <Button label="Open your own run" variant="secondary" disabled={isBusy} onPress={() => openRun(own)} /> : <Button label="Start your own run" variant="secondary" disabled={isBusy} onPress={() => void start(month, true)} />) : null}
      {firstMonth ? (
        <View style={styles.others}>
          <HrSheetText>Start another run</HrSheetText>
          <Button label="Leaver run" variant="secondary" disabled={isBusy} onPress={() => open(() => openHrAddress(`${PAYROLL_PATH}?leaver=choose`))} />
          {maySeePeople ? <Button label="Extra run" variant="secondary" disabled={isBusy} onPress={() => open(() => router.push(extraRunPage))} /> : null}
        </View>
      ) : null}
      {problem ? <HrSheetText tone="problem">{problem}</HrSheetText> : null}
      {existing && !ofHr && !own ? <Button label="Open that run" variant="secondary" size="sm" fullWidth={false} onPress={() => open(() => openHrAddress(runByIdPath(existing)))} /> : null}
    </HrSheet>
  );
}

/** For the Owner alone: opens the run of a month for the people whose pay they have hidden, or starts it. */
export function HrOwnRunButton({ month, run, mayStart }: { month: string; run: ListedRun | undefined; mayStart: boolean }) {
  const { start, isBusy, problem } = useStartMonth();
  if (run) return <Button label="Open your own run" variant="secondary" size="sm" fullWidth={false} onPress={() => openHrAddress(runPath(run))} />;
  if (!mayStart) return null;
  return (
    <>
      <Button label="Start your own run" variant="secondary" size="sm" fullWidth={false} loading={isBusy} onPress={() => void start(month, true)} />
      {problem ? <HrSheetText tone="problem">{problem}</HrSheetText> : null}
    </>
  );
}

const styles = StyleSheet.create({ others: { gap: spacing.sm, marginTop: spacing.sm } });
