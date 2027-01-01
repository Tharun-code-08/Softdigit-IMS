import { StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { useListAddress } from '@/hooks/use-list-address';
import { useListShop } from '@/hooks/use-shop-scope';
import { billSupplierName, useSupplierBillList } from '@/hooks/use-supplier-bills';
import { formatDate, formatMoney } from '@/lib/format';
import { documentStatus, statusChips } from '@/lib/kit/document-status';
import { spacing } from '@/theme';

const TABS = ['ISSUED', 'PARTIALLY_PAID', 'PAID', 'VOID'] as const;
const CHIPS = statusChips('supplier-bill', TABS);

/** Supplier bills and what is still owed on each (Accounting › Bills › Supplier bills). The tab around it has the button for a new one. */
export function SupplierBillList() {
  const shop = useListShop();
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', status: TABS });
  const list = useSupplierBillList({ shopId: shop.shopId, ...asked });

  return (
    <PermissionGate permission="shop:read">
      <View style={styles.wrap}>
        <ListPage
          list={list}
          about="the supplier bills"
          part={`${shop.shopId}${JSON.stringify(asked)}`}
          search={{ value: asked.search, placeholder: 'Search by number or supplier', onSearch: (search) => change({ search }) }}
          empty={{ icon: 'document-text-outline', title: 'No supplier bills yet', message: 'Bill a goods receipt from its page, or record an expense with New supplier bill.' }}
          isFiltered={isFiltered}
          onShowAll={showAll}
          renderItem={(bill) => (
            <OpenCard
              title={`${bill.billNumber} · ${billSupplierName(bill)}`}
              about={[formatDate(bill.billDate), formatMoney(bill.totalValue, bill.currency), bill.toPay > 0 && bill.status !== 'VOID' ? `to pay ${formatMoney(bill.toPay, bill.currency)}` : null, shop.nameOf(bill.shopId)].filter(Boolean).join(' · ')}
              statuses={[documentStatus('supplier-bill', bill.status)]}
              hint="Opens the bill"
              onPress={() => router.push(`/supplier-bills/${bill.id}` as Href)}
            />
          )}
        >
          <FilterChips options={CHIPS} value={asked.status ?? ''} onChange={(status) => change({ status })} />
        </ListPage>
      </View>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ wrap: { flex: 1, padding: spacing.base, paddingBottom: 0 } });
