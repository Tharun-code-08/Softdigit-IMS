import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { FilterChips } from '@/components/FilterChips';
import { HrRow } from '@/components/hr/HrLinks';
import { HrNotUpToDate, HrSection, HrText } from '@/components/hr/HrParts';
import { EmptyState, Screen } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSetupList } from '@/hooks/use-hr-setup';
import { getApiErrorMessage } from '@/lib/api-error';
import { GROUPS, STATE, summaryOf, titleOf, type SetupLine } from '@/lib/hr/setup-text';
import { colors, spacing } from '@/theme';

/** What HR still has to enter. Nothing is ticked here: a line is done when the thing itself is entered. `show=open`: only what is not done. */
export default function HrSetupScreen() {
  const { changePeople, holds } = useHrRights();
  return (
    <Screen style={styles.screen}>
      {changePeople && holds('employee:write')
        ? <SetupList />
        // It names people whose records are not complete.
        : <EmptyState icon="lock-closed-outline" title="The setup list is for the Owner and HR" message="They see there what is still missing before each part can start." />}
    </Screen>
  );
}

function SetupList() {
  const query = useHrSetupList();
  const insets = useSafeAreaInsets();
  const { data: lines } = query;
  if (lines === undefined) return query.isError ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load the setup list.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />;
  if (lines === null) return <EmptyState icon="checkmark-outline" title="The setup list is not switched on" message="Once it is switched on for your company, you see here what is entered and what is still missing." />;
  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} tintColor={colors.primary} />}
    >
      <HrText tone="muted">What is entered, and what is still missing. Each line opens the page where you enter it.</HrText>
      <HrNotUpToDate query={query} />
      <Groups lines={lines} />
    </ScrollView>
  );
}

function Groups({ lines }: { lines: SetupLine[] }) {
  const onlyOpen = useLocalSearchParams<{ show?: string }>().show === 'open';
  const visible = onlyOpen ? lines.filter(({ state }) => state !== 'DONE') : lines;
  const { tone, title, message } = summaryOf(lines);
  return (
    <>
      <HrSection title={title} warning={tone === 'warning'}>{message ? <HrText>{message}</HrText> : null}</HrSection>
      <View>
        <FilterChips value={onlyOpen ? 'open' : 'all'} onChange={(next) => router.setParams({ show: next === 'open' ? next : undefined })} options={[{ value: 'all', label: 'All' }, { value: 'open', label: 'Still open' }]} />
      </View>
      {visible.length === 0 ? <EmptyState icon="checkmark-circle-outline" title="Nothing is open" message="Every line of the list is done." /> : null}
      {GROUPS.map(({ key, title: name }) => {
        const all = lines.filter(({ group }) => group === key);
        const rows = visible.filter(({ group }) => group === key);
        if (rows.length === 0) return null;
        return (
          <HrSection key={key} title={name}>
            <HrText tone="muted">{`${all.filter(({ state }) => state === 'DONE').length} of ${all.length} done`}</HrText>
            {rows.map((line) => <SetupRow key={line.key} line={line} />)}
          </HrSection>
        );
      })}
    </>
  );
}

function SetupRow({ line }: { line: SetupLine }) {
  const title = titleOf(line);
  return <HrRow title={title} text={title === line.text ? undefined : line.text} status={STATE[line.state]} to={line.to} />;
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base, gap: spacing.md },
});
