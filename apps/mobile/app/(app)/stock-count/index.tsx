import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useCanMake } from '@/hooks/use-apps';
import { useCountNumbers, useKeptCounts } from '@/hooks/use-count-sheet';
import { useListAddress } from '@/hooks/use-list-address';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useStocktakes } from '@/hooks/use-stock-count';
import { useWholeList } from '@/hooks/use-whole-list';
import { useNoAnswer } from '@/hooks/use-work-copy';
import { laidOver } from '@/lib/count-sheet';
import { formatDate, instantText } from '@/lib/format';
import { ID } from '@/lib/kit/address';
import { documentStatus } from '@/lib/kit/document-status';
import { entryOf } from '@/lib/send-counts';
import { countProgress, countTitle, isCountable, isWaiting, isYours, type Stocktake } from '@/lib/stock-count';
import { useAuthStore } from '@/store/authStore';

/** Counting (including a recount) happens on the count screen; everything after submit is on the review screen. */
const pageOf = ({ id, status }: Stocktake) => (isCountable(status) ? `/stock-count/${id}` : `/stock-count/${id}/review`) as Href;
const idOf = ({ id }: Stocktake) => id;

function howFar(count: Stocktake): string {
  const { counted, total } = countProgress(count);
  return isCountable(count.status) ? `${counted} of ${total} counted` : `${total} item${total === 1 ? '' : 's'}`;
}

/** Stock › Stock counts, of one shop: the server lists no more at once. */
export default function StockCountListScreen() {
  const user = useAuthStore((s) => s.user);
  // Starting a count means choosing an approver; the server lists the people who may approve for this shop.
  const canCreate = useCanMake('stock-count');
  const { shops, shopId: workingShop } = useShopScope();
  const { asked, change } = useListAddress({ shop: ID }, ['shop']);
  const shop = shops.find(({ id }) => id === asked.shop) ?? shops.find(({ id }) => id === workingShop) ?? shops[0];
  const query = useStocktakes(shop?.id ?? '');
  // Without an answer the counts that this phone has can still be counted.
  // With what was counted in them since.
  useCountNumbers('');
  const kept = useKeptCounts().flatMap(({ count }) => (count.shopId === shop?.id ? [laidOver(count, entryOf(count.id), user?.id)] : []));
  const isOfPhone = useNoAnswer(query, shop?.id ?? '') && kept.length > 0;
  const rows = query.data ?? (isOfPhone ? kept : []);
  const reading = isOfPhone ? { data: rows, isError: false, isRefetchError: false, error: null, refetch: query.refetch } : query;
  const list = useWholeList(reading, rows, idOf);
  const isOfSeveral = shops.length > 1;

  return (
    <PermissionGate permission={['shop:read', 'stock:read']}>
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the stock counts"
          part={shop?.id ?? ''}
          shown={isOfPhone ? 'No signal. These counts are on this phone.' : isOfSeveral && shop ? `Counts of ${shop.shopName}` : undefined}
          empty={{ icon: 'clipboard-outline', title: 'No stock counts yet', message: canCreate ? 'Start one to check what is on the shelf against the system.' : 'Your role can’t start a count.' }}
          add={canCreate ? { label: 'New count', onPress: () => router.push('/stock-count/new' as Href) } : null}
          renderItem={(count) => (
            <OpenCard
              title={`${count.sessionNumber} · ${countTitle(count)}`}
              about={[instantText(count.createdAt), count.scheduledDate ? `for ${formatDate(count.scheduledDate)}` : '', howFar(count)].filter(Boolean).join(' · ')}
              statuses={[documentStatus('stock-count', count.status), ...(isYours(count, user?.id) ? [{ label: 'Yours', tone: 'primary' as const }] : []), ...(isWaiting(count.status) && count.approvalAssigneeId === user?.id ? [{ label: 'Waits for you', tone: 'warning' as const }] : [])]}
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
