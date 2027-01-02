import { useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useListAddress } from '@/hooks/use-list-address';
import { useListShop } from '@/hooks/use-shop-scope';
import { useQuoteRequests } from '@/hooks/use-supplier-quotes';
import { useWholeList } from '@/hooks/use-whole-list';
import { hasPermission } from '@/lib/permissions';
import { matchesSearch, requestStatus, requestText, type QuoteRequest } from '@/lib/supplier-quotes';
import { useAuthStore } from '@/store/authStore';

const idOf = ({ id }: QuoteRequest) => id;

/** Procurement › Supplier quotes: what suppliers were asked for prices of. They are asked on the website. */
export default function SupplierQuotesScreen() {
  const user = useAuthStore((s) => s.user);
  const shop = useListShop();
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search' });
  const query = useQuoteRequests(hasPermission(user, 'rfq:read'));
  const { search = '' } = asked;
  const rows = useMemo(() => (query.data ?? []).filter((request) => (!shop.shopId || request.shopId === shop.shopId) && matchesSearch(request, search)), [query.data, shop.shopId, search]);
  const list = useWholeList(query, rows, idOf);
  return (
    <PermissionGate permission="rfq:read">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the quote requests"
          part={`${shop.shopId}${search}`}
          search={{ value: asked.search, placeholder: 'Search by number, title or supplier', onSearch: (typed) => change({ search: typed }) }}
          empty={{ icon: 'pricetags-outline', title: 'No quote requests yet', message: 'On the website you ask several suppliers for their prices. What they answer stands here.' }}
          shown={shop.shown}
          isFiltered={isFiltered}
          onShowAll={showAll}
          renderItem={(request) => (
            <OpenCard title={request.number} about={requestText(request, shop.nameOf(request.shopId, request.shopName))} statuses={[requestStatus(request)]} hint="Opens the quotes" onPress={() => router.push(`/supplier-quotes/${request.id}` as Href)} />
          )}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
