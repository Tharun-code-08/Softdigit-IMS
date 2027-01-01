import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { Badge, Button, Card, EmptyState, Muted, Screen, Subtitle } from '@/components/ui';
import { confirmAlert } from '@/components/ConfirmSheet';
import { showToast } from '@/components/Toast';
import { useDeleteNotification, useMarkAllRead, useMarkRead, useNotificationList, useUnreadCount } from '@/hooks/use-notifications';
import { countLabel, notificationRoute, OPENS_ON_WEBSITE, priorityLabel, priorityTone, type ServerNotification } from '@/lib/notification-rules';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDate, plainCodes } from '@/lib/format';
import { isHrLink } from '@/lib/hr/hr-links';
import { openHrWebsite } from '@/lib/hr/open-page';
import { colors, spacing, typography } from '@/theme';

/**
 * Notifications (mobile roadmap P13): the server's list for this workspace, the same one the
 * website's bell shows. Tap to open its screen (and mark it read), mark all read, delete.
 */
export default function NotificationsScreen() {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const list = useNotificationList(filter === 'unread');
  const unread = useUnreadCount();
  const markRead = useMarkRead();
  const markAll = useMarkAllRead();
  const remove = useDeleteNotification();
  const items = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  const unreadCount = unread.data ?? 0;

  function open(item: ServerNotification) {
    if (!item.isRead) markRead.mutate(item.id);
    const route = notificationRoute(item);
    if (route) router.push(route as Href);
    else if (item.deepLink && isHrLink(item.deepLink)) openHrWebsite(item.deepLink);
    else showToast(OPENS_ON_WEBSITE, 'info');
  }

  function onDelete(item: ServerNotification) {
    confirmAlert('Delete notification', 'Remove this notification?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => remove.mutate(item.id, { onError: (err) => showToast(getApiErrorMessage(err, 'Could not delete it. Try again.'), 'error') }),
      },
    ]);
  }

  return (
    <Screen style={styles.screen}>
      <FilterChips
        value={filter}
        onChange={(v) => setFilter(v as 'all' | 'unread')}
        options={[
          { value: 'all', label: 'All' },
          { value: 'unread', label: unreadCount ? `Unread (${countLabel(unreadCount)})` : 'Unread' },
        ]}
      />
      {unreadCount > 0 ? (
        <Button
          label="Mark all as read"
          variant="secondary"
          size="sm"
          loading={markAll.isPending}
          onPress={() => markAll.mutate(undefined, { onError: (err) => showToast(getApiErrorMessage(err, 'Could not mark them read. Try again.'), 'error') })}
        />
      ) : null}

      {list.isPending ? (
        <View style={styles.loading}><ActivityIndicator color={colors.primary} /></View>
      ) : list.isError ? (
        <EmptyState icon="cloud-offline-outline" message={getApiErrorMessage(list.error, 'Could not load notifications.')} />
      ) : items.length === 0 ? (
        <EmptyState icon="notifications-off-outline" message={filter === 'unread' ? 'Nothing unread' : 'No notifications yet'} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          refreshControl={<RefreshControl refreshing={list.isRefetching} onRefresh={() => void list.refetch()} />}
          onEndReached={() => { if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage(); }}
          onEndReachedThreshold={0.4}
          ListFooterComponent={list.isFetchingNextPage ? <ActivityIndicator color={colors.primary} /> : undefined}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => {
            const label = priorityLabel(item.priority);
            return (
              <Pressable onPress={() => open(item)} accessibilityRole="button" accessibilityHint={item.isRead ? undefined : 'Unread'}>
                <Card style={!item.isRead ? styles.unreadCard : undefined}>
                  <View style={styles.row}>
                    <View style={styles.main}>
                      <View style={styles.titleRow}>
                        <Subtitle style={styles.title}>{plainCodes(item.title)}</Subtitle>
                        {!item.isRead ? <View style={styles.unreadDot} /> : null}
                      </View>
                      <Muted style={styles.body}>{item.message}</Muted>
                      <View style={styles.footer}>
                        <Muted style={styles.date}>{formatDate(item.createdAt)}</Muted>
                        {label ? <Badge label={label} tone={priorityTone(item.priority)} /> : null}
                      </View>
                    </View>
                    <Pressable
                      style={styles.deleteButton}
                      onPress={() => onDelete(item)}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={`Delete notification: ${plainCodes(item.title)}`}
                    >
                      <Ionicons name="close" size={20} color={colors.muted} />
                    </Pressable>
                  </View>
                </Card>
              </Pressable>
            );
          }}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0, gap: spacing.md },
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
  list: { gap: spacing.sm, paddingBottom: spacing.xl },
  row: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  main: { flex: 1 },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.xs },
  title: { fontSize: typography.size.base, flex: 1 },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.primary, marginLeft: spacing.sm },
  body: { fontSize: typography.size.sm, lineHeight: 18, marginBottom: spacing.sm },
  footer: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  date: { fontSize: typography.size.xs },
  deleteButton: { padding: spacing.sm, marginRight: -spacing.sm },
  unreadCard: { backgroundColor: colors.primary + '08', borderLeftColor: colors.primary, borderLeftWidth: 2 },
});
