import { StyleSheet } from 'react-native';
import { FilterChips } from '@/components/FilterChips';
import { FoldedRow, ListPage } from '@/components/kit/ListPage';
import { PermissionGate } from '@/components/PermissionGate';
import { ReportTiles } from '@/components/ReportTiles';
import { Screen } from '@/components/ui';
import { useListAddress } from '@/hooks/use-list-address';
import { useOpenProduct } from '@/hooks/use-open-product';
import { useStockAgeing } from '@/hooks/use-reports';
import { useListShop, useShopScope } from '@/hooks/use-shop-scope';
import { countText } from '@/lib/accounting-home';
import { formatCurrency, instantText } from '@/lib/format';
import { AGE_BANDS, AGE_IN_ADDRESS, AGE_WORDS, AGES_ASKED, bandAsked, MOST_AGEING } from '@/lib/sales-reports';
import { shopsShown } from '@/lib/stock-reports';

const CHIPS = [{ value: '', label: 'All' }, ...AGE_BANDS.map((band) => ({ value: AGE_IN_ADDRESS[band], label: AGE_WORDS[band] }))];

/** Reports › Stock ageing: how long goods have been lying there since they last moved, and the money in them, the oldest first. */
export default function StockAgeingReportScreen() {
  const { shops } = useShopScope();
  const shop = useListShop();
  const openProduct = useOpenProduct();
  const { asked, change, isFiltered, showAll } = useListAddress({ age: AGES_ASKED });
  const { list, bands } = useStockAgeing(shop.shopId, bandAsked(asked.age));
  const isCut = list.rows.length >= MOST_AGEING;

  return (
    <PermissionGate permission="report:view">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the stock ageing report"
          part={`${shop.shopId}${asked.age ?? ''}`}
          shown={[shopsShown(shops, shop.shopId), isCut ? `The ${MOST_AGEING} oldest` : undefined].filter(Boolean).join(' · ') || undefined}
          isFiltered={isFiltered}
          onShowAll={showAll}
          empty={{ icon: 'cube-outline', title: 'No stock', message: 'Nothing is in stock.' }}
          header={bands ? <ReportTiles tiles={bands.map(({ band, items, value }) => ({ label: AGE_WORDS[band], value: formatCurrency(value), caption: countText(items, 'product') }))} /> : undefined}
          renderItem={({ productId, productCode, name, shopId, currentStock, days, value, lastMovedAt }) => (
            <FoldedRow
              title={[name || productCode, shop.nameOf(shopId)].filter(Boolean).join(' · ')}
              text={`${formatCurrency(value)}, not moved for ${countText(days, 'day')}`}
              facts={[
                { label: 'Code', value: productCode },
                { label: 'Stock qty', value: currentStock },
                { label: 'Last moved', value: lastMovedAt ? instantText(lastMovedAt) : undefined },
              ]}
              open={openProduct(productId)}
            />
          )}
        >
          <FilterChips options={CHIPS} value={asked.age ?? ''} onChange={(age) => change({ age })} />
        </ListPage>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
