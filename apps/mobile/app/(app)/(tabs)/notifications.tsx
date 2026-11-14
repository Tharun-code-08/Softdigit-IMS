import { useState, useMemo } from 'react';
import { FlatList, View, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Screen, Card, Muted, Subtitle, Badge, Button, EmptyState } from '@/components/ui';
import { useNotifications } from '@/hooks/use-notifications';
import { colors, spacing, typography } from '@/theme';
import { formatDate } from '@/lib/format';
import { logNotificationRead, logNotificationDeleted } from '@/lib/audit-logging';
import { confirmAlert } from '@/components/ConfirmSheet';

const PRIORITY_COLORS = {
  critical: colors.danger,
  high: colors.warning,
  normal: colors.info,
  low: colors.muted,
};

type FilterType = 'all' | 'unread' | 'critical' | 'high' | 'normal';

export default function NotificationsScreen() {
  const {
    notifications,
    unreadCount,
    markAsRead,
    markAllAsRead,
    deleteNotification,
    filterNotifications,
  } = useNotifications();
  const [filter, setFilter] = useState<FilterType>('all');

  const filtered = useMemo(() => {
    switch (filter) {
      case 'unread':
        return filterNotifications({ isRead: false });
      case 'critical':
        return filterNotifications({ priority: 'critical' });
      case 'high':
        return filterNotifications({ priority: 'high' });
      case 'normal':
        return filterNotifications({ priority: 'normal' });
      default:
        return notifications;
    }
  }, [filter, notifications, filterNotifications]);

  async function onNotificationPress(id: string, isRead: boolean) {
    if (!isRead) {
      markAsRead(id);
      await logNotificationRead(id);
    }
  }

  function onDeleteNotification(id: string) {
    confirmAlert('Delete notification', 'Remove this notification?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          deleteNotification(id);
          await logNotificationDeleted(id);
        },
      },
    ]);
  }

  return (
    <Screen style={styles.screen}>
      {/* Header with actions */}
      <View style={styles.header}>
        {unreadCount > 0 && (
          <Badge label={String(unreadCount)} tone="danger" />
        )}
      </View>

      {/* Filter tabs */}
      <View style={styles.filters}>
        <FilterButton
          label="All"
          active={filter === 'all'}
          count={notifications.length}
          onPress={() => setFilter('all')}
        />
        <FilterButton
          label="Unread"
          active={filter === 'unread'}
          count={unreadCount}
          onPress={() => setFilter('unread')}
        />
        <FilterButton
          label="Critical"
          active={filter === 'critical'}
          count={filterNotifications({ priority: 'critical' }).length}
          onPress={() => setFilter('critical')}
        />
      </View>

      {/* Mark all as read button */}
      {unreadCount > 0 && (
        <Button
          label="Mark all as read"
          variant="secondary"
          size="sm"
          onPress={markAllAsRead}
        />
      )}

      {/* Notifications list */}
      {notifications.length === 0 ? (
        <EmptyState
          message="No notifications yet"
          icon="notifications-off-outline"
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          message={`No ${filter} notifications`}
          icon="notifications-outline"
        />
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <Pressable onPress={() => onNotificationPress(item.id, item.isRead)}>
              <Card style={!item.isRead ? styles.unreadCard : undefined}>
                <View style={styles.notificationContent}>
                  {/* Left accent bar */}
                  <View
                    style={[
                      styles.priorityBar,
                      { backgroundColor: PRIORITY_COLORS[item.priority] },
                    ]}
                  />

                  {/* Main content */}
                  <View style={styles.mainContent}>
                    <View style={styles.titleRow}>
                      <Subtitle style={styles.title}>{item.title}</Subtitle>
                      {!item.isRead && (
                        <View style={styles.unreadDot} />
                      )}
                    </View>

                    <Muted style={styles.body}>{item.body}</Muted>

                    <View style={styles.footer}>
                      <Muted style={styles.date}>
                        {formatDate(item.createdAt)}
                      </Muted>
                      <Badge label={item.priority.toUpperCase()} />
                    </View>
                  </View>

                  {/* Delete button */}
                  <Pressable
                    style={styles.deleteButton}
                    onPress={() => onDeleteNotification(item.id)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`Delete notification: ${item.title}`}
                  >
                    <Ionicons name="close" size={20} color={colors.muted} />
                  </Pressable>
                </View>
              </Card>
            </Pressable>
          )}
        />
      )}
    </Screen>
  );
}

function FilterButton({
  label,
  active,
  count,
  onPress,
}: {
  label: string;
  active: boolean;
  count: number;
  onPress: () => void;
}) {
  return (
    <Pressable
      style={[styles.filterButton, active && styles.filterButtonActive]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!active }}
    >
      <Badge
        label={`${label}${count > 0 ? ` (${count})` : ''}`}
        tone={active ? 'primary' : 'default'}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.lg,
  },
  filters: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.lg,
    flexWrap: 'wrap',
  },
  filterButton: {
    // 44dp touch target around the smaller badge.
    minHeight: 44,
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterButtonActive: {
    opacity: 1,
  },
  notificationContent: {
    flexDirection: 'row',
    gap: spacing.md,
    alignItems: 'flex-start',
  },
  priorityBar: {
    width: 4,
    height: '100%',
    borderRadius: 2,
    marginTop: spacing.xs,
  },
  mainContent: {
    flex: 1,
  },
  titleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.xs,
  },
  title: {
    fontSize: typography.size.base,
    flex: 1,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.primary,
    marginLeft: spacing.sm,
  },
  body: {
    fontSize: typography.size.sm,
    lineHeight: 18,
    marginBottom: spacing.md,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  date: {
    fontSize: typography.size.xs,
  },
  deleteButton: {
    padding: spacing.sm,
    marginRight: -spacing.sm,
  },
  unreadCard: {
    backgroundColor: colors.primary + '08',
    borderLeftColor: colors.primary,
    borderLeftWidth: 2,
  },
});
