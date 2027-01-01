import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { HrHistoryFilterSheet } from '@/components/hr/HrHistoryFilterSheet';
import { HrHistoryList } from '@/components/hr/HrHistoryList';
import { HrNoScreenshots } from '@/components/hr/HrParts';
import { Button, EmptyState, Muted, Screen } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrHistory } from '@/hooks/use-hr-history';
import { useHrLeaveOn } from '@/hooks/use-hr-setup';
import { filtersIn, filtersText, historyKinds, type HistoryAddress } from '@/lib/hr/history-filters';
import { spacing } from '@/theme';

/** Every change in HR, by kind, day and person. The filters stand in the address, so that a link can open a part: `person` is the employee. */
export default function HrHistoryScreen() {
  const { holds } = useHrRights();
  return (
    <Screen style={styles.screen}>
      {holds('employee:write') ? <History /> : <EmptyState icon="lock-closed-outline" message="The change history is for the people who may change staff records." />}
    </Screen>
  );
}

function History() {
  const address = useLocalSearchParams<HistoryAddress>();
  const { holds, changePeople, hasHrRole, giveHr } = useHrRights();
  // As on the pages of leave.
  const leave = useHrLeaveOn(changePeople).data?.available;
  const kinds = historyKinds({ seesPay: holds('payroll:read'), seesRights: hasHrRole || giveHr, seesLeave: changePeople ? leave : false }, address.kind);
  const filters = filtersIn(address, kinds);
  const { employeeId } = filters;
  const list = useHrHistory(filters);
  const [choosing, setChoosing] = useState(false);

  const name = employeeId ? list.rows.find(({ employee }) => employee?.id === employeeId)?.employee?.name ?? 'one person' : null;
  const words = filtersText(filters, kinds);
  const isFiltered = Boolean(employeeId || filters.kind || filters.from || filters.to);
  const showAll = () => router.setParams({ kind: undefined, from: undefined, to: undefined, person: undefined });

  return (
    <>
      {/* The lines have salaries and the ends of bank accounts. */}
      <HrNoScreenshots />
      <View style={styles.tools}>
        <Muted style={styles.shown}>{name ? `About ${name}. ${words}` : words}</Muted>
        {isFiltered ? <Button label="Show everything" variant="ghost" size="sm" fullWidth={false} onPress={showAll} /> : null}
        <Button label="Filter" icon="filter-outline" variant="secondary" size="sm" fullWidth={false} accessibilityLabel="Filter the change history" onPress={() => setChoosing(true)} />
      </View>
      {/* Another choice begins at its newest change. */}
      <HrHistoryList key={JSON.stringify(filters)} list={list} kind={filters.kind} showPeople={!employeeId} />
      {choosing ? <HrHistoryFilterSheet filters={filters} kinds={kinds} onShow={(next) => router.setParams({ kind: next.kind, from: next.from, to: next.to })} onClose={() => setChoosing(false)} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  tools: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: spacing.sm, marginBottom: spacing.sm },
  shown: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
});
