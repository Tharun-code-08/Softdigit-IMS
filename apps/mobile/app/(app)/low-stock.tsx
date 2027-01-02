import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { Section, Statuses, Words } from '@/components/kit/Parts';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductSearch } from '@/components/ProductSearch';
import { Screen } from '@/components/ui';
import { Unavailable } from '@/components/Unavailable';
import { useLinkFilter } from '@/hooks/use-apps';
import { useListAddress } from '@/hooks/use-list-address';
import { useLowStock } from '@/hooks/use-low-stock';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useListShop, useShopScope } from '@/hooks/use-shop-scope';
import { PRODUCTS } from '@/lib/apps/manifest';
import { isClosedToAll } from '@/lib/apps/resolve';
import { moduleBlockedMessage } from '@/lib/auth/access-state';
import { ALL_SHOPS } from '@/lib/context-line';
import { ID } from '@/lib/kit/address';
import { lowStockStatus, lowStockText } from '@/lib/low-stock';
import { EVERY_SHOP } from '@/lib/working-shop';

/** The list of the products can be narrowed to what is low without the reports. */
const IN_PRODUCTS = { label: 'See low stock in Products', href: '/products?show=low_stock' as Href };

/** What is at or below its minimum. The server shows it to whoever may see stock, so here the page says itself when reports are off or not in the plan. */
export default function LowStockScreen() {
  const seesProducts = useLinkFilter()(PRODUCTS);
  const reports = useMobileConfig({ passive: true }).data?.modules.reports;
  return (
    <PermissionGate permission={['report:view', 'stock:read']}>
      {reports && isClosedToAll(reports) ? <Unavailable title={reports.blockedBy === 'plan' ? 'Not in your plan' : undefined} message={moduleBlockedMessage(reports)} exit={seesProducts ? IN_PRODUCTS : undefined} /> : <LowStock />}
    </PermissionGate>
  );
}

const SEARCH = 'Search by name or code';
const openProduct = (id: string) => router.push(`/products/${id}` as Href);

function LowStock() {
  const canOpen = useLinkFilter()(PRODUCTS);
  const { shops, shopId: workingShop } = useShopScope();
  // The shop is no filter: it says whose stock it is, as the notice or the figure on Home has it.
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', shop: ID }, ['shop']);
  const shop = useListShop(true, asked.shop);
  const list = useLowStock({ shopId: shop.shopId, search: asked.search });
  const { total } = list;
  return (
    <Screen style={styles.screen}>
      <ListPage
        list={list}
        about="what is low"
        part={`${shop.shopId}${asked.search ?? ''}`}
        search={canOpen ? undefined : { value: asked.search, placeholder: SEARCH, onSearch: (search) => change({ search }) }}
        shown={total === null ? undefined : `${total} product${total === 1 ? '' : 's'}${shop.shown ? ` in ${shop.shown}` : ''}`}
        isFiltered={isFiltered}
        onShowAll={showAll}
        empty={{ icon: 'checkmark-circle-outline', message: 'No product is below its minimum stock level.' }}
        renderItem={(row) => {
          const title = row.name || row.productCode;
          const about = [row.productCode, lowStockText(row), shop.nameOf(row.shopId, row.shopName)].filter(Boolean).join(' · ');
          const statuses = [lowStockStatus(row)];
          if (canOpen) return <OpenCard title={title} about={about} statuses={statuses} hint="Opens the product" onPress={() => openProduct(row.productId)} />;
          return (
            <Section>
              <Words tone="strong">{title}</Words>
              <Words tone="muted">{about}</Words>
              <Statuses statuses={statuses} />
            </Section>
          );
        }}
      >
        {canOpen ? <ProductSearch search={asked.search} placeholder={SEARCH} shopId={shop.shopId || workingShop} onSearch={(search) => change({ search })} onFound={({ id }) => openProduct(id)} /> : null}
        {shops.length > 1 ? (
          <FilterChips options={[{ value: EVERY_SHOP, label: ALL_SHOPS }, ...shops.map(({ id, shopName }) => ({ value: id, label: shopName }))]} value={shop.shopId || EVERY_SHOP} onChange={(id) => change({ shop: id })} keepsChosenInView />
        ) : null}
      </ListPage>
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
