import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useListAddress } from '@/hooks/use-list-address';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useStocktakes } from '@/hooks/use-stock-count';
import { useWholeList } from '@/hooks/use-whole-list';
import { instantText } from '@/lib/format';
import { ID } from '@/lib/kit/address';
import { documentStatus } from '@/lib/kit/document-status';
import { hasAnyPermission } from '@/lib/permissions';
import { countProgress, countTitle, isCountable, isWaiting, type Stocktake } from '@/lib/stock-count';
import { useAuthStore } from '@/store/authStore';

/** Counting (including a recount) happens on the count screen; everything after submit is on the review screen. */
const pageOf = ({ id, status }: Stocktake) => (isCountable(status) ? `/stock-count/${id}` : `/stock-count/${id}/review`) as Href;
const idOf = ({ id }: Stocktake) => id;

function howFar(count: Stocktake): string {
  const { counted, total } = countProgress(count);
  return isCountable(count.status) ? `${counted}/${total} counted` : `${total} item${total === 1 ? '' : 's'}`;
}

/** Stock › Stock counts, of one shop: the server lists no more at once. */
export default function StockCountListScreen() {
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  // Starting a count means choosing an approver; the server lists the people who may approve for this shop.
  const canStart = !isReadOnly && hasAnyPermission(user, 'shop:write', 'stock_count:write');
  const { shops, shopId: workingShop } = useShopScope();
  const { asked, change } = useListAddress({ shop: ID }, ['shop']);
  const shop = shops.find(({ id }) => id === asked.shop) ?? shops.find(({ id }) => id === workingShop) ?? shops[0];
  const query = useStocktakes(shop?.id ?? '');
  const list = useWholeList(query, query.data ?? [], idOf);
  const isOfSeveral = shops.length > 1;

  return (
    <PermissionGate permission={['shop:read', 'stock:read']}>
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the stock counts"
          part={shop?.id ?? ''}
          shown={isOfSeveral && shop ? `Counts of ${shop.shopName}` : undefined}
          empty={{ icon: 'clipboard-outline', title: 'No stock counts yet', message: canStart ? 'Start one to check what is on the shelf against the system.' : 'Your role can’t start a count.' }}
          add={canStart ? { label: 'New count', onPress: () => router.push('/stock-count/new' as Href) } : null}
          renderItem={(count) => (
            <OpenCard
              title={`${count.sessionNumber} · ${countTitle(count)}`}
              about={`${instantText(count.createdAt)} · ${howFar(count)}`}
              statuses={[documentStatus('stock-count', count.status), ...(isWaiting(count.status) && count.approvalAssigneeId === user?.id ? [{ label: 'Waits for you', tone: 'warning' as const }] : [])]}
              hint="Opens the count"
              onPress={() => router.push(pageOf(count))}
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
