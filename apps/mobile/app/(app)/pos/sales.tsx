import { StyleSheet } from 'react-native';
import { router, Stack, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { DayStepper } from '@/components/kit/Steppers';
import { PermissionGate } from '@/components/PermissionGate';
import { EmptyState, Screen } from '@/components/ui';
import { useListAddress } from '@/hooks/use-list-address';
import { useMoney } from '@/hooks/use-party-money';
import { useTills, useTillSales } from '@/hooks/use-pos';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopScope } from '@/hooks/use-shop-scope';
import { ID } from '@/lib/kit/address';
import { companyToday, dayIn, isRealDay } from '@/lib/kit/clock';
import { saleStatuses, saleText } from '@/lib/pos/till-sales';
import { tillShop } from '@/lib/pos/till';

/** The bills of the till on one day, to open and print one again. Opened from the till, with its shop and, where there are several, with the till. */
export default function TillSalesScreen() {
  // An older server has no such list, and the till shows no way to it.
  const canList = useServerCan('till-sales');
  const scope = useShopScope();
  const money = useMoney();
  const { asked, change } = useListAddress({ shopId: ID, tillId: ID, day: isRealDay }, ['shopId', 'tillId', 'day']);
  const shopId = tillShop(asked.shopId ?? '', scope.shops, scope.shopId);
  const today = companyToday();
  const day = dayIn(asked.day, today);
  const tills = useTills(shopId).data ?? [];
  const tillId = asked.tillId ?? '';
  const list = useTillSales({ shopId, day, tillId }, canList);

  return (
    <PermissionGate permission="shop:write">
      <Stack.Screen options={{ title: day === today ? 'Today’s sales' : 'Till sales' }} />
      <Screen style={styles.screen}>
        {canList ? (
          <ListPage
            list={list}
            about="the sales of the till"
            part={JSON.stringify([shopId, tillId, day])}
            empty={{ icon: 'receipt-outline', title: 'No sales on this day', message: 'Bills made at the till stand here.' }}
            renderItem={(sale) => (
              <OpenCard
                title={[sale.number, sale.buyer].filter(Boolean).join(' · ')}
                about={saleText(sale, { showsTill: tills.length > 1, money })}
                statuses={saleStatuses(sale, money)}
                hint="Opens the bill, to print it again"
                onPress={() => router.push({ pathname: '/pos/receipt', params: { invoiceId: sale.id, from: 'list' } } as unknown as Href)}
              />
            )}
          >
            {scope.shops.length > 1 ? <FilterChips options={scope.shops.map(({ id, shopName }) => ({ value: id, label: shopName }))} value={shopId} onChange={(id) => change({ shopId: id, tillId: '' })} keepsChosenInView /> : null}
            {tills.length > 1 ? <FilterChips options={[{ value: '', label: 'All tills' }, ...tills.map(({ id, name }) => ({ value: id, label: name }))]} value={tillId} onChange={(id) => change({ tillId: id })} keepsChosenInView /> : null}
            <DayStepper value={day} onChange={(next) => change({ day: next })} max={today} />
          </ListPage>
        ) : <EmptyState icon="receipt-outline" message="The sales of the till can’t be listed here yet. Find the bill under Bills." />}
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
