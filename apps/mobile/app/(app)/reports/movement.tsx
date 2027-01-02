import { StyleSheet } from 'react-native';
import { FoldedRow, ListPage } from '@/components/kit/ListPage';
import { PermissionGate } from '@/components/PermissionGate';
import { DaysChips } from '@/components/reports/DaysChips';
import { Screen } from '@/components/ui';
import { useOpenProduct } from '@/hooks/use-open-product';
import { useReportDays } from '@/hooks/use-report-days';
import { useFastMovingReport } from '@/hooks/use-reports';
import { useShopScope } from '@/hooks/use-shop-scope';
import { inThoseDays, type DaysKind } from '@/lib/report-days';
import { shopsShown } from '@/lib/stock-reports';

const KINDS: readonly DaysKind[] = ['last-90-days', 'last-30-days', 'this-month', 'last-month'];

/** Reports › Stock movement: what left the shelf most. */
export default function StockMovementReportScreen() {
  const { shops, listShopId } = useShopScope();
  const openProduct = useOpenProduct();
  const asked = useReportDays('last-90-days');
  const { from, to } = asked.days;
  const list = useFastMovingReport(listShopId, asked.days);

  return (
    <PermissionGate permission="report:view">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the stock movement report"
          part={`${listShopId}${from}${to}`}
          shown={shopsShown(shops, listShopId)}
          empty={{ icon: 'swap-horizontal-outline', title: 'No movement yet', message: `Nothing was issued ${inThoseDays(asked.days)}.` }}
          renderItem={({ productId, productCode, name, issued, perDay, isFast }) => (
            <FoldedRow
              title={name || productCode}
              text={`${issued} issued, ${perDay.toFixed(2)} a day`}
              statuses={isFast ? [{ label: 'Fast', tone: 'success' }] : []}
              facts={[{ label: 'Code', value: productCode }]}
              open={openProduct(productId)}
            />
          )}
        >
          <DaysChips kinds={KINDS} of={asked} />
        </ListPage>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
