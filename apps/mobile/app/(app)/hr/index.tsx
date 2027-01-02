import { useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { router, useIsFocused, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { AppBar } from '@/components/AppBar';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrHomeCards } from '@/components/hr/HrHomeCards';
import { HrPagesList } from '@/components/hr/HrPagesList';
import { HrNoScreenshots } from '@/components/hr/HrParts';
import { SearchBar } from '@/components/SearchBar';
import { Screen } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrHome } from '@/hooks/use-hr-home';
import { useHrPages } from '@/hooks/use-hr-pages';
import { usePageEnd } from '@/hooks/use-page-end';
import { getApiErrorMessage } from '@/lib/api-error';
import { homeOf } from '@/lib/hr/home-rows';
import { hrKeys } from '@/lib/hr/hr-keys';
import { firstPage } from '@/lib/hr/hr-menu';
import { employeesPath } from '@/lib/hr/hr-pages';
import { openHrAddress } from '@/lib/hr/open-page';
import { colors, spacing } from '@/theme';

/**
 * The first page of HR: what needs an answer and how today goes, and below it every HR page of this app. Somebody whom the
 * server does not show HR home comes to payroll, or else to the first page that is theirs.
 */
export default function HrHomeScreen() {
  const end = usePageEnd();
  const queryClient = useQueryClient();
  const isInFront = useIsFocused();
  const { holds } = useHrRights();
  const mayAsk = holds('employee:read');
  const query = useHrHome(mayAsk && isInFront);
  const home = homeOf(query.data);
  const hasNoHome = !mayAsk || (query.data !== undefined && !home);
  const pages = useHrPages(query.data !== 'OFF');
  useFirstPage(hasNoHome && pages.isKnown ? firstPage(pages.links, query.data === 'OFF')?.route : undefined, isInFront);

  // Not what the query says: that is true each minute too.
  const [pulled, setPulled] = useState(false);
  async function refresh() {
    setPulled(true);
    await queryClient.invalidateQueries({ queryKey: hrKeys.all });
    setPulled(false);
  }

  return (
    <Screen style={styles.screen}>
      <AppBar title="HR" app="hr" />
      {/* Home says what salaries come to, and what people owe. */}
      {holds('payroll:read') ? <HrNoScreenshots /> : null}
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: end }]} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => void refresh()} tintColor={colors.primary} />}>
        {mayAsk ? <SearchBar placeholder="Search people" onSubmit={(typed) => openHrAddress(employeesPath(typed))} /> : null}
        {home ? <HrHomeCards home={home} query={query} isInFront={isInFront} /> : null}
        {!home && !hasNoHome ? (query.isError ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load HR home.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />) : null}
        <HrPagesList pages={pages} isInFront={isInFront} />
      </ScrollView>
    </Screen>
  );
}

/**
 * Opens a page over this one, once. Going back from it leads here, where the other apps and the account are in the bar on top.
 * Not after another page was in front, from a link or a tap: whoever comes back from that one wants to be here.
 */
function useFirstPage(page: Href | undefined, isInFront: boolean): void {
  const mayOpen = useRef(isInFront);
  useEffect(() => {
    if (!isInFront) {
      mayOpen.current = false;
      return;
    }
    if (!page || !mayOpen.current) return;
    mayOpen.current = false;
    router.push(page);
  }, [page, isInFront]);
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base, paddingBottom: spacing['2xl'] },
});
