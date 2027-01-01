import { memo, useCallback } from 'react';
import { FlatList, RefreshControl, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import type { Ionicons } from '@expo/vector-icons';
import { ErrorState } from '@/components/ErrorState';
import { ListFooterLoader } from '@/components/ListFooterLoader';
import { ListSkeleton } from '@/components/ListSkeleton';
import { StaleNotice } from '@/components/StaleNotice';
import { Button, EmptyState, Muted } from '@/components/ui';
import type { PagedList as PagedListState } from '@/hooks/use-paged-list';
import { colors, spacing } from '@/theme';

/** So many rows are drawn before the list shows: a little more than fills a tall phone. */
const FIRST_ROWS = 12;
/** So many screens of rows stay drawn, half of them on either side of what is shown. */
const SCREENS = 7;

/** One row, which is drawn again only when it is another row, or is to be drawn in another way. */
const Row = memo(function Row({ item, draw }: { item: unknown; draw: (row: never) => React.ReactElement }) {
  return draw(item as never);
});

/**
 * The list part for `usePagedList`: skeleton, rows that load more to the end, pull to refresh (the
 * spinner turns only then), the rows kept when a refresh fails, and a retry under them when the next
 * page fails.
 */
export function PagedList<T>({
  list,
  renderItem,
  empty,
  failedMessage,
  header,
  windowSize,
  contentContainerStyle,
}: {
  list: PagedListState<T>;
  /**
   * Draws a row. In a long list hand in the same function each time (`useCallback`, or one outside the page), which changes when something
   * else than the row does: then loading more, or typing in a search, leaves the rows alone that are there.
   */
  renderItem: (row: T) => React.ReactElement;
  empty: { message: string; icon?: keyof typeof Ionicons.glyphMap; title?: string; actionLabel?: string; onAction?: () => void };
  /** "Could not load goods receipts." */
  failedMessage: string;
  /** Above the first row. It scrolls away with the rows. */
  header?: React.ReactElement;
  /** How many screens of rows stay drawn, for a long list whose rows have fields to type in. Left out: 7. */
  windowSize?: number;
  contentContainerStyle?: StyleProp<ViewStyle>;
}) {
  const draw = useCallback(({ item }: { item: T }) => <Row item={item} draw={renderItem} />, [renderItem]);
  if (list.view === 'loading') return <ListSkeleton />;
  if (list.view === 'error') return <ErrorState message={list.error ? `${failedMessage} ${list.error}` : failedMessage} onRetry={list.refresh} />;
  return (
    <View style={styles.fill}>
      {list.refreshFailed ? <StaleNotice onRetry={list.refresh} /> : null}
      <FlatList
        data={list.rows}
        keyExtractor={(row) => list.rowId(row)}
        renderItem={draw}
        onEndReached={list.loadMore}
        onEndReachedThreshold={0.5}
        initialNumToRender={FIRST_ROWS}
        windowSize={windowSize ?? SCREENS}
        refreshControl={<RefreshControl refreshing={list.pulled ?? list.refreshing} onRefresh={list.refresh} tintColor={colors.primary} />}
        ListHeaderComponent={header}
        ListEmptyComponent={<EmptyState {...empty} />}
        ListFooterComponent={
          list.moreFailed ? (
            <View style={styles.more}>
              <Muted>{`Couldn’t load more.${list.error ? ` ${list.error}` : ''}`}</Muted>
              <Button label="Try again" variant="secondary" size="sm" fullWidth={false} onPress={list.retryMore} />
            </View>
          ) : (
            <ListFooterLoader loading={list.loadingMore} />
          )
        }
        contentContainerStyle={contentContainerStyle}
        keyboardShouldPersistTaps="handled"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  more: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.md },
});
