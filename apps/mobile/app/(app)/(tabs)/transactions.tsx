import { useMemo } from 'react';
import { RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { Link, router, type Href } from 'expo-router';
import { AppBar } from '@/components/AppBar';
import { ListGroup } from '@/components/ListGroup';
import { Badge, Button, IconCircle, ListRow, Muted, Screen } from '@/components/ui';
import { useSectionLinks } from '@/hooks/use-apps';
import { useAskAiRoom } from '@/hooks/use-ask-ai';
import { recentActivity } from '@/lib/activity';
import { useDashboard } from '@/hooks/use-dashboard';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import { spacing } from '@/theme';

/** Transactions tab: every stock movement type, with a direct "New" where allowed, then recent activity. */
export default function TransactionsScreen() {
  const user = useAuthStore((s) => s.user);
  const readOnly = useReadOnlyPlan();
  const items = useSectionLinks('inventory', 'transactions');
  const dashboard = useDashboard();
  const room = useAskAiRoom();
  // The bar on top says "All shops" then, and these are of one.
  const { across } = useShopScope();
  const activity = useMemo(() => recentActivity(dashboard.data, 6), [dashboard.data]);

  return (
    <Screen style={styles.screen}>
      <AppBar title="Transactions" />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: spacing['2xl'] + room }]}
        refreshControl={<RefreshControl refreshing={dashboard.isRefetching} onRefresh={() => void dashboard.refetch()} />}
      >
        <ListGroup>
          {items.map((item) => (
            <ListRow
              key={item.id}
              left={<IconCircle name={item.icon} tone="default" size={40} />}
              title={item.label}
              subtitle={item.description}
              right={
                !readOnly && item.createRoute && (!item.createPermission || hasPermission(user, item.createPermission)) ? (
                  <Button
                    label="New"
                    icon="add"
                    variant="ghost"
                    size="sm"
                    fullWidth={false}
                    accessibilityLabel={`New ${item.label.replace(/s$/, '').toLowerCase()}`}
                    onPress={() => router.push(item.createRoute as Href)}
                  />
                ) : undefined
              }
              onPress={() => router.push(item.route)}
            />
          ))}
        </ListGroup>

        {activity.length > 0 ? (
          <ListGroup title={across && dashboard.shopName ? `Recent activity in ${dashboard.shopName}` : 'Recent activity'}>
            {activity.map((a) => (
              <Link key={a.key} href={a.href as Href} asChild>
                <ListRow
                  left={<IconCircle name={a.icon} tone="default" size={36} />}
                  title={a.title}
                  subtitle={a.subtitle}
                  right={<Badge {...a.status} />}
                />
              </Link>
            ))}
          </ListGroup>
        ) : dashboard.isLoading ? null : (
          <Muted style={styles.empty}>{dashboard.refused ?? 'No receipts or issues yet.'}</Muted>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base },
  empty: { textAlign: 'center', marginTop: spacing.base },
});
