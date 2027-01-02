import { useMemo } from 'react';
import { RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { Link, router, type Href } from 'expo-router';
import { AppBar } from '@/components/AppBar';
import { ListGroup } from '@/components/ListGroup';
import { Badge, IconCircle, ListRow, Muted, Screen } from '@/components/ui';
import { useDocumentGroups } from '@/hooks/use-apps';
import { useAskAiRoom } from '@/hooks/use-ask-ai';
import { useDashboard } from '@/hooks/use-dashboard';
import { useShopScope } from '@/hooks/use-shop-scope';
import { recentActivity } from '@/lib/activity';
import { spacing } from '@/theme';

/** The tab "Documents": the list of every kind of document in Inventory, then what was done last. New ones come from the "+" and from each list. */
export default function DocumentsScreen() {
  const groups = useDocumentGroups();
  const dashboard = useDashboard();
  const room = useAskAiRoom();
  // The bar on top says "All shops" then, and these are of one.
  const { across } = useShopScope();
  // What was read before is not theirs to see any more once the server refuses it.
  const figures = dashboard.refused ? undefined : dashboard.data;
  const activity = useMemo(() => recentActivity(figures, 6), [figures]);

  return (
    <Screen style={styles.screen}>
      <AppBar title="Documents" />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: spacing['2xl'] + room }]}
        refreshControl={<RefreshControl refreshing={dashboard.isRefetching} onRefresh={() => void dashboard.refetch()} />}
      >
        {groups.map((group) => (
          <ListGroup key={group.id} title={group.title}>
            {group.links.map((link) => (
              <ListRow key={link.id} left={<IconCircle name={link.icon} tone="default" size={40} />} title={link.label} subtitle={link.description} onPress={() => router.push(link.route)} />
            ))}
          </ListGroup>
        ))}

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
        ) : dashboard.data || dashboard.refused ? (
          <Muted style={styles.empty}>{dashboard.refused ?? 'No receipts or issues yet.'}</Muted>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base },
  empty: { textAlign: 'center', marginTop: spacing.base },
});
