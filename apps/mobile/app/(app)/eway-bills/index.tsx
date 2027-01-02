import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useEwayBillList, useEwayShop } from '@/hooks/use-eway-bills';
import { useListAddress } from '@/hooks/use-list-address';
import { useServerCan } from '@/hooks/use-server-can';
import { useListShop } from '@/hooks/use-shop-scope';
import { ewayParty, ewayRoute, ewayTitle } from '@/lib/eway-bill';
import { formatCurrency, formatDate } from '@/lib/format';
import { documentStatus, statusChips } from '@/lib/kit/document-status';

const TABS = ['DRAFT', 'GENERATED', 'CANCELLED'] as const;
const CHIPS = statusChips('eway-bill', TABS);

/** E-way bills. One is made from a customer bill or a delivery note, so there is no button for a new one. */
export default function EwayBillsScreen() {
  const canSearch = useServerCan('document-search');
  const shop = useEwayShop();
  // The list takes no shop: where the server does not narrow it, it holds those of every shop.
  const { nameOf } = useListShop(false);
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', status: TABS });
  const list = useEwayBillList(asked);

  return (
    <PermissionGate permission="shop:read">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the e-way bills"
          part={JSON.stringify(asked)}
          search={canSearch ? { value: asked.search, placeholder: 'Search by number, document or party', onSearch: (search) => change({ search }) } : undefined}
          empty={{ icon: 'car-outline', title: shop ? `No e-way bills in ${shop.shopName} yet` : 'No e-way bills yet', message: 'Open a customer bill or a delivery note and make its e-way bill from there.' }}
          shown={shop ? `E-way bills of ${shop.shopName}` : undefined}
          isFiltered={isFiltered}
          onShowAll={showAll}
          renderItem={(bill) => (
            <OpenCard
              title={`${ewayTitle(bill)} · ${ewayParty(bill)}`}
              about={[bill.documentNumber, formatDate(bill.documentDate), formatCurrency(bill.totalValue), bill.vehicleNumber, shop ? null : nameOf(bill.shopId)].filter(Boolean).join(' · ')}
              statuses={[documentStatus('eway-bill', bill.status)]}
              hint="Opens the e-way bill"
              onPress={() => router.push(ewayRoute(bill) as Href)}
            />
          )}
        >
          <FilterChips options={CHIPS} value={asked.status ?? ''} onChange={(status) => change({ status })} />
        </ListPage>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
