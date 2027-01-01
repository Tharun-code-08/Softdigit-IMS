import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppBar } from '@/components/AppBar';
import { SwitchedOff } from '@/components/crm/bits';
import { DealRow } from '@/components/crm/rows';
import { ErrorState } from '@/components/ErrorState';
import { FilterChips } from '@/components/FilterChips';
import { ListSkeleton } from '@/components/ListSkeleton';
import { PagedList } from '@/components/PagedList';
import { SearchBar } from '@/components/SearchBar';
import { Screen } from '@/components/ui';
import { useCrmSetup, useDeals } from '@/hooks/use-crm';
import { spacing } from '@/theme';

/** Sales in progress as a list, stage by stage. Won and lost ones stand below their own stage. */
export default function DealsScreen() {
  const setup = useCrmSetup();
  const { doc } = setup;
  const [chosen, setChosen] = useState('');
  const [stage, setStage] = useState('');
  const [q, setQ] = useState('');
  const isOn = doc?.features.deals === true;
  const pipelines = (doc?.pipelines ?? []).filter((one) => one.active);
  const pipeline = pipelines.find((one) => one.key === chosen) ?? pipelines[0];
  // With one way of selling the server is not told which.
  const list = useDeals({ stage, q, pipeline: pipelines.length > 1 ? pipeline?.key : undefined, enabled: isOn });
  return (
    <Screen style={styles.screen}>
      <AppBar title="Deals" app="crm" />
      <View style={styles.body}>
        {!doc ? (setup.isError ? <ErrorState message="Could not load the CRM settings." onRetry={() => void setup.refetch()} /> : <ListSkeleton />) : !isOn ? <SwitchedOff what="Deals" /> : (
          <>
            <SearchBar placeholder="Deal, person or company" onSearch={(typed) => setQ(typed.trim())} />
            {pipelines.length > 1 ? <FilterChips options={pipelines.map((one) => ({ value: one.key, label: one.name }))} value={pipeline.key} onChange={(next) => { setChosen(next); setStage(''); }} /> : null}
            <FilterChips options={[{ value: '', label: 'All open' }, ...(pipeline?.stages ?? []).filter((one) => one.active).map((one) => ({ value: one.key, label: one.name }))]} value={stage} onChange={setStage} />
            <PagedList
              key={`${pipeline?.key}|${stage}|${q}`}
              list={list}
              renderItem={(deal) => <DealRow deal={deal} doc={doc} />}
              failedMessage="Could not load the deals."
              empty={q ? { icon: 'search-outline', title: 'Nothing found', message: 'Search for another deal or person.' } : { icon: 'trending-up-outline', title: 'No deals here', message: 'A deal is added on the page of a lead.' }}
              contentContainerStyle={styles.rows}
            />
          </>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  body: { flex: 1, paddingHorizontal: spacing.base, paddingTop: spacing.base },
  rows: { gap: spacing.sm, paddingBottom: spacing.xl },
});
