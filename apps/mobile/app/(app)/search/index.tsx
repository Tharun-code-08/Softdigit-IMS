import { useCallback, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { OpenCard } from '@/components/kit/OpenCard';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ProductScanner } from '@/components/ProductScanner';
import { SearchBar } from '@/components/SearchBar';
import { StaleNotice } from '@/components/StaleNotice';
import { Button, EmptyState, IconButton, Muted, Screen } from '@/components/ui';
import { useLinkFilter } from '@/hooks/use-apps';
import { useGlobalSearch, useSearchKinds } from '@/hooks/use-global-search';
import { useListAddress } from '@/hooks/use-list-address';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { usePageEnd } from '@/hooks/use-page-end';
import { useRecentPicks } from '@/hooks/use-recent-picks';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopScope } from '@/hooks/use-shop-scope';
import { FEWEST_LETTERS, openedId, openedPage, PRODUCTS, rulesOf, type SearchHit, type SearchRules } from '@/lib/search-kinds';
import { useIsOnline } from '@/lib/network';
import { colors, spacing, typography } from '@/theme';

/**
 * The search over everything: what somebody types is looked for among products, people and documents at once, a few of each, with the way to the
 * whole list. Somebody who works in one shop searches there first. `app`: where it was opened, `scan`: the camera opens at once.
 */
export default function SearchScreen() {
  const params = useLocalSearchParams<{ scan?: string }>();
  const { asked, change } = useListAddress({ search: 'search', app: ['inventory', 'accounting'] }, ['app']);
  const config = useMobileConfig();
  const kinds = useSearchKinds(asked.app ?? 'inventory');
  const canScan = useLinkFilter()(PRODUCTS);
  const [isScanning, setScanning] = useState(params.scan === '1');
  // The shortcut of the app's icon can open this page once more over itself: only the one in front has the camera.
  useFocusEffect(useCallback(() => () => setScanning(false), []));
  const { picks, remember } = useRecentPicks('opened');
  const isOnline = useIsOnline();
  const findsPhones = useServerCan('document-search');
  const end = usePageEnd();

  const { shops, listShopId, across } = useShopScope();
  const [isEverywhere, setEverywhere] = useState(false);
  const shopId = isEverywhere ? '' : listShopId;
  const inShop = shopId ? shops.find(({ id }) => id === shopId)?.shopName : undefined;
  const search = asked.search ?? '';
  const { isAsked, exact, groups, isLoading, hasFailed, isSaved, retry } = useGlobalSearch({ kinds, search, shopId });
  const lately = picks.flatMap((pick) => {
    const page = openedPage(pick.id, kinds);
    return page ? [{ ...pick, page }] : [];
  });

  function open(id: string, title: string, page: string) {
    remember({ id, title });
    router.push(page as Href);
  }

  // Without the settings it is not known yet what can be searched, and the list would change under the finger.
  if (config.isPending && config.fetchStatus === 'fetching') return <Screen><ListSkeleton /></Screen>;
  if (kinds.length === 0) return <Screen><EmptyState icon="search-outline" message="Search is not available for your account." /></Screen>;

  const isNothing = isAsked && !isLoading && exact.length + groups.length === 0;
  const nameOf = ({ shopId: of, shopName }: SearchHit) => (shops.length > 1 && !shopId ? (shopName || shops.find(({ id }) => id === of)?.shopName) : undefined);
  const card = (hit: SearchHit, rules: SearchRules | undefined, isAlone = false) => (
    <OpenCard
      key={openedId(hit)}
      title={hit.title}
      about={[isAlone ? rules?.label : null, hit.about, nameOf(hit)].filter(Boolean).join(' · ')}
      statuses={hit.status ? [hit.status] : []}
      hint="Opens it"
      onPress={() => (rules ? open(openedId(hit), hit.title, rules.page(hit.id)) : undefined)}
    />
  );

  return (
    <Screen style={styles.screen}>
      <View style={styles.bar}>
        <SearchBar initial={search} placeholder={findsPhones ? 'Name, number or mobile' : 'Name or number'} autoFocus={params.scan !== '1' && !search} onSearch={(typed) => change({ search: typed.trim() })} style={styles.field} />
        {canScan ? <IconButton icon="barcode-outline" accessibilityLabel="Scan a barcode" onPress={() => setScanning(true)} /> : null}
      </View>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: end }]} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        {!across ? (
          <View style={styles.shop}>
            <Muted style={styles.shopWords}>{inShop ? `Searching in ${inShop}` : 'Searching in all shops'}</Muted>
            <Button label={isEverywhere ? 'Only my working shop' : 'Look in all shops'} variant="ghost" size="sm" fullWidth={false} onPress={() => setEverywhere(!isEverywhere)} />
          </View>
        ) : null}

        {!isAsked ? (
          lately.length > 0 ? (
            <View style={styles.group}>
              <Text style={styles.title} accessibilityRole="header">Opened lately</Text>
              {lately.map(({ id, title, page }) => <OpenCard key={id} title={title} about={rulesOf(id.slice(0, id.indexOf(':')) as SearchHit['kind'])?.label} hint="Opens it" onPress={() => open(id, title, page)} />)}
            </View>
          ) : <EmptyState icon="search-outline" message={`Type at least ${FEWEST_LETTERS} letters of a name or a number.`} />
        ) : null}

        {hasFailed ? <StaleNotice message={isOnline ? 'Some records could not be searched. Try again.' : 'You’re offline, so not everything could be searched.'} onRetry={retry} /> : null}
        {isSaved ? <Muted>These products are from this phone, as the server did not answer.</Muted> : null}

        {exact.length > 0 ? <View style={styles.group}>{exact.map((hit) => card(hit, rulesOf(hit.kind), true))}</View> : null}
        {groups.map(({ rules, hits, hasMore }) => (
          <View key={rules.kind} style={styles.group}>
            <View style={styles.head}>
              <Text style={[styles.title, styles.grows]} accessibilityRole="header">{rules.label}</Text>
              {hasMore && !isEverywhere ? <Button label="Show all" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Show all ${rules.label.toLowerCase()} for ${search}`} onPress={() => router.push(rules.list(search) as Href)} /> : null}
            </View>
            {hits.map((hit) => card(hit, rules))}
            {/* The list itself shows the shop that they work in, and would leave some of these out. */}
            {hasMore && isEverywhere ? <Muted>There are more. Type more of the name or the number to find them.</Muted> : null}
          </View>
        ))}

        {isLoading ? <ActivityIndicator color={colors.primary} accessibilityLabel="Searching" style={styles.loading} /> : null}
        {isNothing && !hasFailed ? (
          <View accessibilityLiveRegion="polite">
            <EmptyState
              icon="search-outline"
              title="Nothing found"
              message={inShop ? `Nothing in ${inShop} matches “${search}”.` : `Nothing matches “${search}”.`}
              {...(inShop ? { actionLabel: 'Look in all shops', onAction: () => setEverywhere(true) } : {})}
            />
          </View>
        ) : null}
      </ScrollView>
      <ProductScanner visible={isScanning && canScan} onClose={() => setScanning(false)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
  field: { flex: 1, marginBottom: 0 },
  content: { gap: spacing.md },
  shop: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
  shopWords: { flexGrow: 1, flexShrink: 1, flexBasis: 140 },
  group: { gap: spacing.sm },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  grows: { flexGrow: 1, flexShrink: 1, flexBasis: 140 },
  title: { fontSize: typography.size.lg, fontWeight: '600', color: colors.text },
  loading: { paddingVertical: spacing.lg },
});
