import { StyleSheet } from 'react-native';
import { ListPage } from '@/components/kit/ListPage';
import { Section, Statuses, Words } from '@/components/kit/Parts';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useFastMovingReport } from '@/hooks/use-reports';
import { useShopScope } from '@/hooks/use-shop-scope';
import { shopsShown } from '@/lib/stock-reports';

/** Reports › Stock movement: what left the shelf most in the last 90 days. */
export default function StockMovementReportScreen() {
  const { shops, listShopId } = useShopScope();
  const list = useFastMovingReport(listShopId);

  return (
    <PermissionGate permission="report:view">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the stock movement report"
          part={listShopId}
          shown={shopsShown(shops, listShopId)}
          empty={{ icon: 'swap-horizontal-outline', title: 'No movement yet', message: 'Nothing was issued in the last 90 days.' }}
          renderItem={({ productCode, name, issued, perDay, isFast }) => (
            <Section>
              <Words tone="strong">{name || productCode}</Words>
              <Words tone="muted">{productCode}</Words>
              <Words>{`${issued} issued in the last 90 days, ${perDay.toFixed(2)} a day`}</Words>
              <Statuses statuses={isFast ? [{ label: 'Fast', tone: 'success' }] : []} />
            </Section>
          )}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
