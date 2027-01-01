import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { DaysFilterSheet } from '@/components/DaysFilterSheet';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useListAddress } from '@/hooks/use-list-address';
import { usePaymentList } from '@/hooks/use-payments';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopScope } from '@/hooks/use-shop-scope';
import { rangeText } from '@/lib/day-range';
import { formatDate, formatMoney } from '@/lib/format';
import { DAY, ID } from '@/lib/kit/address';
import { documentStatus } from '@/lib/kit/document-status';
import type { PaymentSide } from '@/lib/payment-form';
import { methodLabel } from '@/lib/pos/till';

const WORDS = {
  customer: {
    path: '/payments', about: 'the payments received', search: 'Search by number, customer, bill or reference', party: 'One customer',
    empty: { icon: 'cash-outline', title: 'No payments received yet', message: 'A payment is recorded from the bill it pays.' },
  },
  supplier: {
    path: '/supplier-payments', about: 'the payments made', search: 'Search by number, supplier, bill or reference', party: 'One supplier',
    empty: { icon: 'card-outline', title: 'No payments made yet', message: 'A payment is recorded from the supplier bill it pays.' },
  },
} as const;

/** Accounting › Payments received, and Payments made. `party` in the address: those of one customer or supplier. */
export function PaymentList({ side }: { side: PaymentSide }) {
  const { path, about, search: placeholder, party: onePart, empty } = WORDS[side];
  // An older server knows no filter here, and does not say who paid: the bill stands in place of that.
  const canFilter = useServerCan('document-search');
  const { listShopId, shops, across } = useShopScope();
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', from: DAY, to: DAY, party: ID });
  const list = usePaymentList(side, { shopId: listShopId, partyId: asked.party, search: asked.search, from: asked.from, to: asked.to });
  const [isFiltering, setFiltering] = useState(false);
  /** The rows of this list do not name their shop. */
  const shopOf = (shopId: string) => (across && shops.length > 1 ? shops.find(({ id }) => id === shopId)?.shopName : undefined);
  const party = asked.party ? (list.rows[0]?.party?.name ?? onePart) : undefined;

  return (
    <PermissionGate permission="shop:read">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about={about}
          part={JSON.stringify(asked)}
          search={canFilter ? { value: asked.search, placeholder, onSearch: (search) => change({ search }) } : undefined}
          empty={empty}
          add={null}
          shown={canFilter ? [party, rangeText(asked)].filter(Boolean).join(' · ') : undefined}
          isFiltered={canFilter && isFiltered}
          onShowAll={showAll}
          onFilter={canFilter ? () => setFiltering(true) : undefined}
          renderItem={({ id, number, party: who, bill, date, amount, currency, method, shopId, reversedAt }) => (
            <OpenCard
              title={[number, who?.name || bill?.number].filter(Boolean).join(' · ')}
              about={[formatDate(date), formatMoney(amount, currency), method ? methodLabel(method) : null, shopOf(shopId)].filter(Boolean).join(' · ')}
              statuses={reversedAt ? [documentStatus('payment', 'REVERSED')] : []}
              hint="Opens the payment"
              onPress={() => router.push(`${path}/${id}` as Href)}
            />
          )}
        />
      </Screen>
      {isFiltering ? <DaysFilterSheet title="Filter the payments" range={asked} onShow={({ from, to }) => change({ from, to })} onClose={() => setFiltering(false)} /> : null}
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
