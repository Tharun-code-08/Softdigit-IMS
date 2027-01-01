import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useListAddress } from '@/hooks/use-list-address';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useQuotationList } from '@/hooks/use-quotations';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopScope } from '@/hooks/use-shop-scope';
import { formatDate, formatMoney } from '@/lib/format';
import { documentStatus } from '@/lib/kit/document-status';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

/** Sales › Price quotes. */
export default function QuotationsScreen() {
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const canCreate = !isReadOnly && hasPermission(user, 'shop:write');
  const canSearch = useServerCan('document-search');
  const { shops, listShopId, across } = useShopScope();
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search' });
  const list = useQuotationList({ shopId: listShopId, search: asked.search });
  /** The rows of this list do not name their shop. */
  const shopOf = (shopId: string) => (across && shops.length > 1 ? shops.find(({ id }) => id === shopId)?.shopName : undefined);

  return (
    <PermissionGate permission="shop:read">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the price quotes"
          part={JSON.stringify(asked)}
          search={canSearch ? { value: asked.search, placeholder: 'Search by number or customer', onSearch: (search) => change({ search }) } : undefined}
          empty={{ icon: 'pricetag-outline', title: 'No price quotes yet', message: 'A quote tells a customer your prices. Once they agree it becomes a sales order.' }}
          add={canCreate ? { label: 'New quote', onPress: () => router.push('/quotations/new' as Href) } : null}
          isFiltered={canSearch && isFiltered}
          onShowAll={showAll}
          renderItem={(quote) => (
            <OpenCard
              title={`${quote.quoteNumber} · ${quote.customer?.customerName ?? 'Customer'}`}
              about={[formatDate(quote.quoteDate), formatMoney(quote.totalValue), shopOf(quote.shopId)].filter(Boolean).join(' · ')}
              statuses={[documentStatus('sales-quotation', quote.status)]}
              hint="Opens the quote"
              onPress={() => router.push(`/quotations/${quote.id}` as Href)}
            />
          )}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
