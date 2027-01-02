import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Button, Screen } from '@/components/ui';
import { useCanMake } from '@/hooks/use-apps';
import { useListAddress } from '@/hooks/use-list-address';
import { useMaterialRequestList } from '@/hooks/use-material-requests';
import { useReorderCheck } from '@/hooks/use-reorder-check';
import { useServerCan } from '@/hooks/use-server-can';
import { useListShop } from '@/hooks/use-shop-scope';
import { formatDate } from '@/lib/format';
import { documentStatus, statusChips } from '@/lib/kit/document-status';

const TABS = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'ORDERED', 'CANCELLED'] as const;
const CHIPS = statusChips('material-request', TABS);

/** Procurement › Material requests: goods to buy or to move, sent for approval. */
export default function MaterialRequestsScreen() {
  const canCreate = useCanMake('material-requests');
  const canSearch = useServerCan('document-search');
  const shop = useListShop();
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', status: TABS });
  const check = useReorderCheck({ shopId: shop.shopId, shop: shop.shown });
  const list = useMaterialRequestList({ shopId: shop.shopId, status: asked.status, search: canSearch ? asked.search : undefined });

  return (
    <PermissionGate permission={['shop:read', 'material_request:read']}>
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the material requests"
          part={JSON.stringify(asked)}
          search={canSearch ? { value: asked.search, placeholder: 'Search by number', onSearch: (search) => change({ search }) } : undefined}
          empty={{ icon: 'clipboard-outline', title: 'No material requests yet', message: 'A request says what a shop needs, to buy or to move in, and somebody approves it.' }}
          add={canCreate ? { label: 'New request', onPress: () => router.push('/material-requests/new' as Href) } : null}
          shown={shop.shown}
          isFiltered={isFiltered}
          onShowAll={showAll}
          renderItem={({ id, requestNumber, requestDate, requiredBy, purpose, status, shopId, shop: from }) => (
            <OpenCard
              title={requestNumber}
              about={[formatDate(requestDate), purpose === 'TRANSFER' ? 'to move' : 'to buy', requiredBy ? `needed by ${formatDate(requiredBy)}` : null, shop.nameOf(shopId, from?.shopName)].filter(Boolean).join(' · ')}
              statuses={[documentStatus('material-request', status)]}
              hint="Opens the request"
              onPress={() => router.push(`/material-requests/${id}` as Href)}
            />
          )}
        >
          <FilterChips options={CHIPS} value={asked.status ?? ''} onChange={(status) => change({ status })} />
          {check ? <Button label="Check stock levels" icon="pulse-outline" variant="ghost" size="sm" fullWidth={false} onPress={() => void check.run()} loading={check.isRunning} /> : null}
        </ListPage>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
