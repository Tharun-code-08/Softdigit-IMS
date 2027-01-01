import { StyleSheet } from 'react-native';
import { FoldedRow, ListPage } from '@/components/kit/ListPage';
import { PermissionGate } from '@/components/PermissionGate';
import { ReportTiles } from '@/components/ReportTiles';
import { Screen } from '@/components/ui';
import { useOpenProduct } from '@/hooks/use-open-product';
import { useProfitabilityReport } from '@/hooks/use-reports';
import { useShopScope } from '@/hooks/use-shop-scope';
import { formatCurrency } from '@/lib/format';
import { profitAdvice, shopsShown } from '@/lib/stock-reports';

const PERIOD = 'last 90 days';

/** Reports › Profitability: what each product sold for against what it cost. */
export default function ProfitabilityReportScreen() {
  const { shops, listShopId } = useShopScope();
  const openProduct = useOpenProduct();
  const list = useProfitabilityReport(listShopId);
  const sums = list.first?.summary;

  return (
    <PermissionGate permission="report:view">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the profitability report"
          part={listShopId}
          shown={shopsShown(shops, listShopId)}
          empty={{ icon: 'trending-up-outline', title: 'No sales yet', message: 'Nothing was sold in the last 90 days.' }}
          header={sums ? (
            <ReportTiles
              tiles={[
                { label: 'Revenue', value: formatCurrency(sums.revenue), caption: PERIOD },
                { label: 'Profit', value: formatCurrency(sums.profit), caption: PERIOD },
                { label: 'Cost of goods', value: formatCurrency(sums.cogs), caption: PERIOD },
                { label: 'Average margin', value: `${sums.margin}%`, caption: sums.lossMaking > 0 ? `${sums.lossMaking} loss-making` : undefined },
              ]}
            />
          ) : undefined}
          renderItem={({ productId, productCode, name, category, unitsSold, revenue, cogs, profit, margin, recommendation }) => (
            <FoldedRow
              title={name || productCode}
              text={`${formatCurrency(profit)} profit, ${margin}% margin`}
              statuses={[profitAdvice(recommendation)]}
              facts={[
                { label: 'Code', value: productCode },
                { label: 'Category', value: category },
                { label: 'Units sold', value: unitsSold },
                { label: 'Revenue', value: formatCurrency(revenue) },
                { label: 'Cost of goods', value: formatCurrency(cogs) },
                { label: 'Profit', value: formatCurrency(profit) },
              ]}
              open={openProduct(productId)}
            />
          )}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
