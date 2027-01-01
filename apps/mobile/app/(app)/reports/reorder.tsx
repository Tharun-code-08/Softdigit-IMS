import { StyleSheet } from 'react-native';
import { FilterChips } from '@/components/FilterChips';
import { FoldedRow, ListPage } from '@/components/kit/ListPage';
import { PermissionGate } from '@/components/PermissionGate';
import { ReportTiles } from '@/components/ReportTiles';
import { Screen } from '@/components/ui';
import { useListAddress } from '@/hooks/use-list-address';
import { useOpenProduct } from '@/hooks/use-open-product';
import { useReorderReport } from '@/hooks/use-reports';
import { useShopScope } from '@/hooks/use-shop-scope';
import { ID } from '@/lib/kit/address';
import { daysLeft, urgencyOf } from '@/lib/stock-reports';

/** Reports › Reorder, for one shop: the server works it out one shop at a time. */
export default function ReorderReportScreen() {
  const { shops, shopId: workingShop } = useShopScope();
  const { asked, change } = useListAddress({ shop: ID }, ['shop']);
  const shop = shops.find(({ id }) => id === asked.shop) ?? shops.find(({ id }) => id === workingShop) ?? shops[0];
  const isOfSeveral = shops.length > 1;
  const openProduct = useOpenProduct();
  const list = useReorderReport(shop?.id ?? '');
  const sums = list.first?.summary;

  return (
    <PermissionGate permission="report:view">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the reorder report"
          part={shop?.id ?? ''}
          shown={isOfSeveral && shop ? `What to reorder for ${shop.shopName}` : undefined}
          empty={{ icon: 'cube-outline', title: 'Nothing to reorder', message: 'Every product has healthy stock.' }}
          header={sums ? <ReportTiles tiles={[{ label: 'Urgent', value: sums.urgent }, { label: 'Warning', value: sums.warning }, { label: 'Healthy', value: sums.healthy }]} /> : undefined}
          renderItem={({ productId, productCode, name, category, currentStock, minStockLevel, avgSalesPerDay, daysRemaining, suggestedOrderQty, urgency }) => (
            <FoldedRow
              title={name || productCode}
              text={`${currentStock} in stock, ${daysLeft(daysRemaining)}. Order ${suggestedOrderQty}.`}
              statuses={[urgencyOf(urgency)]}
              facts={[
                { label: 'Code', value: productCode },
                { label: 'Category', value: category },
                { label: 'Current stock', value: currentStock },
                { label: 'Minimum stock', value: minStockLevel },
                { label: 'Daily sales', value: avgSalesPerDay },
                { label: 'Order qty', value: suggestedOrderQty },
              ]}
              open={openProduct(productId)}
            />
          )}
        >
          {isOfSeveral ? <FilterChips options={shops.map(({ id, shopName }) => ({ value: id, label: shopName }))} value={shop?.id ?? ''} onChange={(id) => change({ shop: id })} keepsChosenInView /> : null}
        </ListPage>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
