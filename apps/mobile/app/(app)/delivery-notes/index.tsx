import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useDeliveryNoteList, type DeliveryNote } from '@/hooks/use-delivery-notes';
import { useListAddress } from '@/hooks/use-list-address';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopScope } from '@/hooks/use-shop-scope';
import { formatDate } from '@/lib/format';
import { documentStatus, statusChips } from '@/lib/kit/document-status';

const TABS = ['DRAFT', 'POSTED', 'CANCELLED'] as const;
const CHIPS = statusChips('delivery-note', TABS);

const linesOf = ({ _count }: DeliveryNote) => (_count ? `${_count.items} line${_count.items === 1 ? '' : 's'}` : null);

/** Sales › Deliveries: notes to pick, and those delivered. A note is made from a confirmed order, so there is no button for a new one. */
export default function DeliveriesScreen() {
  const canSearch = useServerCan('document-search');
  const { listShopId, shops, across } = useShopScope();
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', status: TABS });
  const list = useDeliveryNoteList({ shopId: listShopId, ...asked });

  return (
    <PermissionGate permission="shop:read">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the deliveries"
          part={JSON.stringify(asked)}
          search={canSearch ? { value: asked.search, placeholder: 'Search by number, customer or order', onSearch: (search) => change({ search }) } : undefined}
          empty={{ icon: 'cube-outline', title: 'No deliveries yet', message: 'Open a confirmed sales order and deliver it from there.' }}
          isFiltered={isFiltered}
          onShowAll={showAll}
          renderItem={(note) => (
            <OpenCard
              title={`${note.dnNumber} · ${note.customer?.customerName ?? 'Customer'}`}
              about={[formatDate(note.dnDate), note.salesOrder?.soNumber, linesOf(note), across && shops.length > 1 ? note.shop?.shopName : null].filter(Boolean).join(' · ')}
              statuses={[documentStatus('delivery-note', note.status)]}
              hint="Opens the delivery"
              onPress={() => router.push(`/delivery-notes/${note.id}` as Href)}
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
