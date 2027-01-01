import { StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { AppBar } from '@/components/AppBar';
import { LeadRow } from '@/components/crm/rows';
import { FilterChips } from '@/components/FilterChips';
import { PagedList } from '@/components/PagedList';
import { SearchBar } from '@/components/SearchBar';
import { IconButton, Screen } from '@/components/ui';
import { LEAD_VIEWS, useCrmAccess, useCrmSetup, useLeads, type LeadView } from '@/hooks/use-crm';
import { useListAddress } from '@/hooks/use-list-address';
import { spacing } from '@/theme';

const VIEWS = LEAD_VIEWS.map(({ value }) => value);
const NOTHING: Record<LeadView, string> = {
  mine: 'You have no open lead.',
  today: 'No follow-up is planned for today.',
  overdue: 'Nothing is late.',
  unassigned: 'Every lead has somebody who works on it.',
  all: 'There is no open lead.',
};

/** The leads this person may see: their own, those of today, late ones, and the ones nobody works on. A search looks in all of them, closed ones too. */
export default function LeadsScreen() {
  const access = useCrmAccess();
  const { doc } = useCrmSetup();
  // In the address, as the tab stays loaded: a notice or a button asks for a part of it there, also for the same one again.
  const { asked, change } = useListAddress({ view: VIEWS, search: 'search' });
  const { view = 'mine', search: q = '' } = asked;
  const list = useLeads(q ? 'all' : view, q);
  const add = () => router.push('/crm/lead-new' as Href);
  return (
    <Screen style={styles.screen}>
      <AppBar title="Leads" app="crm" actions={access.write ? <IconButton icon="add" accessibilityLabel="Add lead" onPress={add} /> : undefined} />
      <View style={styles.body}>
        <SearchBar placeholder="Name, number, company or need" initial={q} onSearch={(search) => change({ search: search.trim() })} />
        {q ? null : <FilterChips options={[...LEAD_VIEWS]} value={view} onChange={(next) => change({ view: next })} />}
        <PagedList
          key={`${view}|${q}`}
          list={list}
          renderItem={(lead) => <LeadRow lead={lead} doc={doc} />}
          failedMessage="Could not load the leads."
          empty={q ? { icon: 'search-outline', title: 'Nothing found', message: 'Search for another name or number.' } : { icon: 'person-add-outline', title: 'No leads here', message: NOTHING[view], ...(access.write ? { actionLabel: 'Add lead', onAction: add } : {}) }}
          contentContainerStyle={styles.rows}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  body: { flex: 1, paddingHorizontal: spacing.base, paddingTop: spacing.base },
  rows: { gap: spacing.sm, paddingBottom: spacing.xl },
});
