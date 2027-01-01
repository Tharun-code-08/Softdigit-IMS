import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { Statuses } from '@/components/kit/Parts';
import { showToast } from '@/components/Toast';
import { Button, Card, IconButton, Muted, Screen } from '@/components/ui';
import { useInbox } from '@/hooks/use-inbox';
import { useListAddress } from '@/hooks/use-list-address';
import { useDeleteNotification, useMarkAllRead, useMarkRead, useUnreadCount } from '@/hooks/use-notifications';
import { getApiErrorMessage } from '@/lib/api-error';
import { plainCodes } from '@/lib/format';
import { isHrLink } from '@/lib/hr/hr-links';
import { openHrWebsite } from '@/lib/hr/open-page';
import { worksOnlyForHr } from '@/lib/hr/who';
import { stampText } from '@/lib/kit/clock';
import { countLabel, notificationRoute, OPENS_ON_WEBSITE, priorityLabel, priorityTone, type ServerNotification } from '@/lib/notification-rules';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * Notifications: the server's list for this workspace, the same one the website's bell shows. A tap opens what it is about and marks it
 * read; all can be marked read, and one can be deleted.
 */
export default function NotificationsScreen() {
  const { asked, change } = useListAddress({ show: ['unread'] }, ['show']);
  const isUnreadOnly = asked.show === 'unread';
  const hrAlone = useAuthStore((s) => worksOnlyForHr(s.user));
  const list = useInbox(isUnreadOnly);
  const unread = useUnreadCount().data ?? 0;
  const markRead = useMarkRead();
  const markAll = useMarkAllRead();
  const remove = useDeleteNotification();

  function open(item: ServerNotification) {
    if (!item.isRead) markRead.mutate(item.id);
    const route = notificationRoute(item);
    if (route) router.push(route as Href);
    else if (item.deepLink && isHrLink(item.deepLink)) openHrWebsite(item.deepLink);
    else showToast(OPENS_ON_WEBSITE, 'info');
  }

  async function askToDelete(item: ServerNotification) {
    const isSure = await confirmAction({ title: 'Delete this notification?', message: plainCodes(item.title), confirmLabel: 'Delete', tone: 'danger', icon: 'trash-outline' });
    if (isSure) remove.mutate(item.id, { onError: (error) => showToast(getApiErrorMessage(error, 'Could not delete it. Try again.'), 'error') });
  }

  return (
    <Screen style={styles.screen}>
      <ListPage
        list={list}
        about="the notifications"
        part={isUnreadOnly ? 'unread' : 'all'}
        empty={{
          icon: 'notifications-off-outline',
          title: isUnreadOnly ? 'No unread notifications' : 'No notifications yet',
          message: hrAlone ? 'New messages for you will show up here.' : 'New alerts about your stock, orders and approvals will show up here.',
        }}
        renderItem={(item) => {
          const priority = priorityLabel(item.priority);
          const title = plainCodes(item.title);
          return (
            <Card style={[styles.card, !item.isRead && styles.unread]}>
              <Pressable onPress={() => open(item)} style={({ pressed }) => [styles.main, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`${item.isRead ? '' : 'Unread. '}${title}. ${item.message}`}>
                <Text style={[styles.title, !item.isRead && styles.titleUnread]}>{title}</Text>
                {item.message ? <Text style={styles.text}>{item.message}</Text> : null}
                <Muted>{stampText(item.createdAt)}</Muted>
                <Statuses statuses={priority ? [{ label: priority, tone: priorityTone(item.priority) }] : []} />
              </Pressable>
              <IconButton icon="close" variant="plain" accessibilityLabel={`Delete notification: ${title}`} onPress={() => void askToDelete(item)} />
            </Card>
          );
        }}
      >
        <View style={styles.top}>
          <FilterChips
            value={isUnreadOnly ? 'unread' : ''}
            onChange={(show) => change({ show })}
            options={[{ value: '', label: 'All' }, { value: 'unread', label: unread > 0 ? `Unread (${countLabel(unread)})` : 'Unread' }]}
          />
          {unread > 0 ? (
            <Button
              label="Mark all read"
              variant="secondary"
              size="sm"
              fullWidth={false}
              loading={markAll.isPending}
              onPress={() => markAll.mutate(undefined, { onError: (error) => showToast(getApiErrorMessage(error, 'Could not mark them read. Try again.'), 'error') })}
            />
          ) : null}
        </View>
      </ListPage>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  top: { marginBottom: spacing.sm },
  card: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs, marginBottom: 0, paddingRight: spacing.xs },
  unread: { backgroundColor: colors.primaryLight, borderColor: colors.primary },
  main: { flex: 1, gap: spacing.xs, borderRadius: radius.md },
  pressed: { backgroundColor: colors.pressed },
  title: { fontSize: typography.size.md, color: colors.text },
  titleUnread: { fontWeight: '700' },
  text: { fontSize: typography.size.base, lineHeight: 20, color: colors.textSecondary },
});
