import { StyleSheet } from 'react-native';
import { FoldedRow, ListPage } from '@/components/kit/ListPage';
import { PermissionGate } from '@/components/PermissionGate';
import { DaysChips } from '@/components/reports/DaysChips';
import { ReportTiles } from '@/components/ReportTiles';
import { Screen } from '@/components/ui';
import { useOpenProduct } from '@/hooks/use-open-product';
import { useReportDays } from '@/hooks/use-report-days';
import { useProfitabilityReport } from '@/hooks/use-reports';
import { useShopScope } from '@/hooks/use-shop-scope';
import { formatCurrency } from '@/lib/format';
import { inThoseDays, type DaysKind } from '@/lib/report-days';
import { profitAdvice, shopsShown } from '@/lib/stock-reports';

const KINDS: readonly DaysKind[] = ['last-90-days', 'last-30-days', 'this-month', 'last-month'];

/** Reports › Profitability: what each product sold for against what it cost. */
export default function ProfitabilityReportScreen() {
  const { shops, listShopId } = useShopScope();
  const openProduct = useOpenProduct();
  const asked = useReportDays('last-90-days');
  const { from, to } = asked.days;
  const list = useProfitabilityReport(listShopId, asked.days);
  const sums = list.first?.summary;

  return (
    <PermissionGate permission="report:view">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the profitability report"
          part={`${listShopId}${from}${to}`}
          shown={shopsShown(shops, listShopId)}
          empty={{ icon: 'trending-up-outline', title: 'No sales yet', message: `Nothing was sold ${inThoseDays(asked.days)}.` }}
          header={sums ? (
            <ReportTiles
              tiles={[
                { label: 'Revenue', value: formatCurrency(sums.revenue) },
                { label: 'Profit', value: formatCurrency(sums.profit) },
                { label: 'Cost of goods', value: formatCurrency(sums.cogs) },
                { label: 'Average margin', value: `${sums.margin}%`, caption: sums.lossMaking > 0 ? `${sums.lossMaking} sold at a loss` : undefined },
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
        >
          <DaysChips kinds={KINDS} of={asked} />
        </ListPage>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
