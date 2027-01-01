import { useState, type ReactElement } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ErrorState } from '@/components/ErrorState';
import { ListFooterLoader } from '@/components/ListFooterLoader';
import { ListSkeleton } from '@/components/ListSkeleton';
import { StaleNotice } from '@/components/StaleNotice';
import { Button, EmptyState, Muted } from '@/components/ui';
import type { PagedList } from '@/hooks/use-paged-list';
import { colors, spacing } from '@/theme';

/**
 * A list below a head that says what the page is about and what can be done with all of it, such as a month. The head stays
 * there while the lines load, when there are none and when they fail, and it scrolls away with them: with large text there is
 * no room for both. A plain list with a search and filters is HrList.
 */
export function HrHeadedList<T>({ list, about, head, readAgain, onPull, renderItem, empty, foot }: {
  list: PagedList<T>;
  /** The name of the list inside a sentence. */
  about: string;
  head: ReactElement;
  /** What is read again when somebody pulls: the head and the lines are two answers, below this key. */
  readAgain: QueryKey;
  /** What else is read anew then, which stands in no query. */
  onPull?: () => Promise<void>;
  renderItem: (row: T) => ReactElement;
  empty: Parameters<typeof EmptyState>[0];
  /** Below the last row. */
  foot?: ReactElement | null;
}) {
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  // Not what the list says: that is true too while it is read again by itself.
  const [pulled, setPulled] = useState(false);
  async function readAll() {
    setPulled(true);
    await Promise.all([queryClient.invalidateQueries({ queryKey: readAgain }), onPull?.()]);
    setPulled(false);
  }
  const refresh = () => void readAll();
  const instead = list.view === 'loading' ? <ListSkeleton /> : list.view === 'error' ? <ErrorState message={`Could not load ${about}. ${list.error ?? ''}`.trim()} onRetry={refresh} /> : <EmptyState {...empty} />;
  return (
    <FlatList
      data={list.view === 'rows' ? list.rows : []}
      keyExtractor={list.rowId}
      renderItem={({ item }) => renderItem(item)}
      onEndReached={list.loadMore}
      onEndReachedThreshold={0.5}
      refreshControl={<RefreshControl refreshing={pulled} onRefresh={refresh} tintColor={colors.primary} />}
      ListHeaderComponent={
        <View style={styles.part}>
          {head}
          {list.refreshFailed ? <StaleNotice onRetry={refresh} /> : null}
        </View>
      }
      ListEmptyComponent={instead}
      ListFooterComponent={
        <View style={styles.part}>
          {list.moreFailed ? (
            <View style={styles.more}>
              <Muted>{`Couldn’t load more.${list.error ? ` ${list.error}` : ''}`}</Muted>
              <Button label="Try again" variant="secondary" size="sm" fullWidth={false} onPress={list.retryMore} />
            </View>
          ) : <ListFooterLoader loading={list.loadingMore} />}
          {foot}
        </View>
      }
      // The last row stays clear of the navigation bar of the phone.
      contentContainerStyle={[styles.rows, { paddingBottom: insets.bottom + spacing.xl }]}
      keyboardShouldPersistTaps="handled"
    />
  );
}

const styles = StyleSheet.create({
  rows: { gap: spacing.sm },
  part: { gap: spacing.md },
  more: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.md },
});
