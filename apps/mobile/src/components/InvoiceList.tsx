import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { DaysFilterSheet } from '@/components/DaysFilterSheet';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { invoiceStatuses, useInvoiceList, type Invoice } from '@/hooks/use-invoices';
import { useListAddress } from '@/hooks/use-list-address';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopScope } from '@/hooks/use-shop-scope';
import { rangeText } from '@/lib/day-range';
import { formatDate, formatMoney } from '@/lib/format';
import { DAY } from '@/lib/kit/address';
import { statusChips } from '@/lib/kit/document-status';
import { canMakeBills } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

const TABS = ['ISSUED', 'PARTIALLY_PAID', 'PAID', 'VOID'] as const;
const CHIPS = statusChips('invoice', TABS);

const owed = ({ status, balance, currency }: Invoice) => (balance > 0 && status !== 'VOID' ? `due ${formatMoney(balance, currency)}` : null);

/** The customer bills (Accounting › Bills, and the /invoices route). `inTab`: below a tab's own bar on top, which has the button for a new one. */
export function InvoiceList({ inTab = false }: { inTab?: boolean } = {}) {
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const findsPhones = useServerCan('document-search');
  const { listShopId, shops, across } = useShopScope();
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', status: TABS, from: DAY, to: DAY });
  const list = useInvoiceList({ shopId: listShopId, ...asked });
  const [isFiltering, setFiltering] = useState(false);
  const add = !isReadOnly && canMakeBills(user) ? { label: 'New invoice', onPress: () => router.push('/invoices/new' as Href) } : null;
  /** The rows of this list do not name their shop. */
  const shopOf = (shopId: string) => (across && shops.length > 1 ? shops.find(({ id }) => id === shopId)?.shopName : undefined);

  const page = (
    <ListPage
      list={list}
      about="the customer bills"
      part={JSON.stringify(asked)}
      search={{ value: asked.search, placeholder: findsPhones ? 'Search by number, customer or mobile' : 'Search by number or customer', onSearch: (search) => change({ search }) }}
      empty={{ icon: 'receipt-outline', title: 'No customer bills yet', message: 'Bill an order or a delivery from its page, or make a bill of its own lines.', ...(inTab && add ? { actionLabel: add.label, onAction: add.onPress } : {}) }}
      add={inTab ? undefined : add}
      shown={rangeText(asked)}
      isFiltered={isFiltered}
      onShowAll={showAll}
      onFilter={() => setFiltering(true)}
      renderItem={(bill) => (
        <OpenCard
          title={`${bill.invoiceNumber} · ${bill.walkInName ?? bill.customer?.customerName ?? 'Customer'}`}
          about={[formatDate(bill.invoiceDate), formatMoney(bill.totalValue, bill.currency), owed(bill), shopOf(bill.shopId)].filter(Boolean).join(' · ')}
          statuses={invoiceStatuses(bill)}
          hint="Opens the bill"
          onPress={() => router.push(`/invoices/${bill.id}` as Href)}
        />
      )}
    >
      <FilterChips options={CHIPS} value={asked.status ?? ''} onChange={(status) => change({ status })} />
    </ListPage>
  );
  return (
    <PermissionGate permission="shop:read">
      {inTab ? <View style={styles.inTab}>{page}</View> : <Screen style={styles.screen}>{page}</Screen>}
      {isFiltering ? <DaysFilterSheet title="Filter the bills" range={asked} onShow={({ from, to }) => change({ from, to })} onClose={() => setFiltering(false)} /> : null}
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  inTab: { flex: 1, padding: spacing.base, paddingBottom: 0 },
});
