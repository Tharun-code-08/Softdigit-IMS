import { StyleSheet } from 'react-native';
import { router, Stack, type Href } from 'expo-router';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { Section, Statuses, Words } from '@/components/kit/Parts';
import { TopButton } from '@/components/kit/TopButton';
import { PermissionGate } from '@/components/PermissionGate';
import { showToast } from '@/components/Toast';
import { Screen } from '@/components/ui';
import { useActionContext } from '@/hooks/use-actions';
import { useAlerts, useMarkAlertRead, useRunAlertChecks } from '@/hooks/use-alerts';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useServerCan } from '@/hooks/use-server-can';
import { useListShop, useShopScope } from '@/hooks/use-shop-scope';
import { useWholeList } from '@/hooks/use-whole-list';
import { alertRoute, alertRows, alertsShown, alertStatus, checkedText, type AlertEvent } from '@/lib/alerts';
import { getApiErrorMessage } from '@/lib/api-error';
import { stampText } from '@/lib/kit/clock';

/** What the server's checks have found: low stock, late purchase orders and the like. Opening one marks it as read. */
export default function AlertsScreen() {
  const isReadOnly = useReadOnlyPlan();
  const { shops } = useShopScope();
  // An older server sends the newest of all shops together: then all of them are shown, as those of one shop may not be among them.
  const shop = useListShop(useServerCan('alerts-by-shop'));
  const query = useAlerts(shop.shopId);
  const may = useActionContext();
  const markRead = useMarkAlertRead();
  const checks = useRunAlertChecks();
  const list = useWholeList(query, alertRows(query.data ?? []), ({ id }) => id);

  const check = () =>
    checks.mutate(undefined, {
      onSuccess: (generated) => showToast(checkedText(generated, shops.length > 1), generated > 0 ? 'success' : 'info'),
      onError: (error) => showToast(getApiErrorMessage(error, 'The checks could not be run. Try again.'), 'error', 4000),
    });

  function open(alert: AlertEvent, route: string | null) {
    if (!alert.isRead && !isReadOnly) markRead.mutate(alert.id, { onError: (error) => (route ? undefined : showToast(getApiErrorMessage(error), 'error')) });
    if (route) router.push(route as Href);
  }

  return (
    <PermissionGate permission="report:view">
      <Screen style={styles.screen}>
        <Stack.Screen options={{ headerRight: isReadOnly ? undefined : () => <TopButton label={checks.isPending ? 'Checking…' : 'Check now'} icon="refresh" onPress={() => (checks.isPending ? undefined : check())} /> }} />
        <ListPage
          list={list}
          about="the alerts"
          part={shop.shopId}
          shown={alertsShown(shops, shop.shopId, query.data?.length ?? 0)}
          empty={{ icon: 'checkmark-circle-outline', title: 'No alerts', message: 'Products below their minimum stock show up here, and purchase orders that are late.' }}
          renderItem={(alert) => {
            const { title, message, triggeredAt, shopId, isRead } = alert;
            const about = [message, [stampText(triggeredAt), shop.nameOf(shopId)].filter(Boolean).join(' · ')].join('\n');
            const route = alertRoute(alert, may);
            if (route !== null || (!isRead && !isReadOnly)) return <OpenCard title={title} about={about} statuses={[alertStatus(alert)]} hint={route ? 'Opens what it is about' : 'Marks it as read'} onPress={() => open(alert, route)} />;
            return (
              <Section>
                <Words tone="strong">{title}</Words>
                <Words tone="muted">{about}</Words>
                <Statuses statuses={[alertStatus(alert)]} />
              </Section>
            );
          }}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
