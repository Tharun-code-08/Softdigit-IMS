import { StyleSheet } from 'react-native';
import { FoldedRow, ListPage } from '@/components/kit/ListPage';
import { PermissionGate } from '@/components/PermissionGate';
import { ReportTiles } from '@/components/ReportTiles';
import { Screen } from '@/components/ui';
import { useOpenProduct } from '@/hooks/use-open-product';
import { useDeadStockReport } from '@/hooks/use-reports';
import { useShopScope } from '@/hooks/use-shop-scope';
import { formatCurrency } from '@/lib/format';
import { deadStockAdvice, severityOf, shopsShown } from '@/lib/stock-reports';

/** Reports › Dead stock: products that have not moved for 90 days, and the money tied up in them. */
export default function DeadStockReportScreen() {
  const { shops, listShopId } = useShopScope();
  const openProduct = useOpenProduct();
  const list = useDeadStockReport(listShopId);
  const sums = list.first?.summary;

  return (
    <PermissionGate permission="report:view">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the dead stock report"
          part={listShopId}
          shown={shopsShown(shops, listShopId)}
          empty={{ icon: 'checkmark-circle-outline', title: 'No dead stock', message: 'Nothing has gone unsold for 90 days.' }}
          header={sums ? <ReportTiles tiles={[{ label: 'Items', value: sums.items }, { label: 'Money tied up', value: formatCurrency(sums.value) }]} /> : undefined}
          renderItem={({ productId, productCode, name, category, supplier, currentStock, stockValue, daysUnsold, severity, recommendation }) => (
            <FoldedRow
              title={name || productCode}
              text={`${formatCurrency(stockValue)} tied up, ${daysUnsold} days unsold`}
              statuses={[severityOf(severity)]}
              facts={[
                { label: 'Code', value: productCode },
                { label: 'Category', value: category },
                { label: 'Supplier', value: supplier },
                { label: 'Stock qty', value: currentStock },
                { label: 'Recommendation', value: deadStockAdvice(recommendation) },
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
