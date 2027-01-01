import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useGoodsIssueList } from '@/hooks/use-goods-issues';
import { useListAddress } from '@/hooks/use-list-address';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopScope } from '@/hooks/use-shop-scope';
import { formatDate } from '@/lib/format';
import { documentStatus, statusChips } from '@/lib/kit/document-status';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

const TABS = ['DRAFT', 'POSTED'] as const;
const CHIPS = statusChips('goods-issue', TABS);

/** Stock › Goods issues. */
export default function GoodsIssuesScreen() {
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const canCreate = !isReadOnly && hasPermission(user, 'goods_issue:create');
  const canSearch = useServerCan('document-search');
  const { shops, listShopId } = useShopScope();
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', status: TABS });
  const list = useGoodsIssueList({ shopId: listShopId, status: asked.status, search: canSearch ? asked.search : undefined });
  const namesShops = shops.length > 1 && !listShopId;

  return (
    <PermissionGate permission="goods_issue:read">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the goods issues"
          part={JSON.stringify(asked)}
          search={canSearch ? { value: asked.search, placeholder: 'Search by number', onSearch: (search) => change({ search }) } : undefined}
          empty={{ icon: 'exit-outline', title: 'No goods issues yet', message: 'Issue stock to a sales order, production or maintenance.' }}
          add={canCreate ? { label: 'New issue', onPress: () => router.push('/goods-issues/new' as Href) } : null}
          isFiltered={isFiltered}
          onShowAll={showAll}
          renderItem={({ id, giNumber, giDate, issueReason, itemCount, status, shop }) => (
            <OpenCard
              title={[giNumber, issueReason].filter(Boolean).join(' · ')}
              about={[formatDate(giDate), itemCount === undefined ? null : `${itemCount} item${itemCount === 1 ? '' : 's'}`, namesShops ? shop?.shopName : null].filter(Boolean).join(' · ')}
              statuses={[documentStatus('goods-issue', status)]}
              hint="Opens the issue"
              onPress={() => router.push(`/goods-issues/${id}` as Href)}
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
