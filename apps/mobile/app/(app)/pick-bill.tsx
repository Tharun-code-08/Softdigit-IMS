import { StyleSheet } from 'react-native';
import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { EmptyState, Screen } from '@/components/ui';
import { useCanMake } from '@/hooks/use-apps';
import { useInvoiceList, type Invoice } from '@/hooks/use-invoices';
import { useListAddress } from '@/hooks/use-list-address';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import type { PagedList } from '@/hooks/use-paged-list';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useServerCan } from '@/hooks/use-server-can';
import { useListShop } from '@/hooks/use-shop-scope';
import { billSupplierName, useSupplierBillList, type SupplierBill } from '@/hooks/use-supplier-bills';
import { moduleBlockedMessage } from '@/lib/auth/access-state';
import { formatDate, formatMoney } from '@/lib/format';
import type { PaymentSide } from '@/lib/payment-form';
import { canMakeBills } from '@/lib/permissions';
import { READ_ONLY_MESSAGE } from '@/lib/plan-wording';
import { useAuthStore } from '@/store/authStore';

/** The link that each side belongs to, which is its module too. */
const LINKS: Record<PaymentSide, string> = { customer: 'payments', supplier: 'supplier-payments' };

/** Which bill is paid: those with something left to pay, and a tap leads to its payment. It stands above whichever app is open, so nobody has to change it. */
export default function PickBillScreen() {
  const { side: asked } = useLocalSearchParams<{ side?: string }>();
  const side: PaymentSide = asked === 'supplier' ? 'supplier' : 'customer';
  const closed = useWhyClosed(side);
  return (
    <PermissionGate permission="shop:read">
      <Stack.Screen options={{ title: side === 'customer' ? 'Receive payment' : 'Pay a supplier' }} />
      <Screen style={styles.screen}>{closed ?? (side === 'customer' ? <CustomerBills /> : <SupplierBills />)}</Screen>
    </PermissionGate>
  );
}

/** What stands in place of the list, or null. */
function useWhyClosed(side: PaymentSide) {
  const user = useAuthStore((state) => state.user);
  const isReadOnly = useReadOnlyPlan();
  const mayRecord = useCanMake(LINKS[side]);
  const { data: config, isLoading } = useMobileConfig({ passive: true });
  const listsUnpaid = useServerCan('unpaid-bills');
  if (!canMakeBills(user)) return <EmptyState icon="lock-closed-outline" message="Your role can’t record payments in this workspace." />;
  if (isReadOnly) return <EmptyState icon="lock-closed-outline" message={READ_ONLY_MESSAGE} />;
  if (!mayRecord) return <EmptyState icon="lock-closed-outline" message={moduleBlockedMessage(config?.modules[LINKS[side]])} />;
  if (listsUnpaid) return null;
  if (isLoading) return <EmptyState icon="hourglass-outline" message="Loading…" />;
  // An older server cannot list only what is unpaid.
  return <EmptyState icon="cash-outline" message="Open the bill that is paid, and record the payment from there." actionLabel="Open the bills" onAction={() => router.replace(`/accounting/bills?side=${side}` as Href)} />;
}

type Bill = { title: string; day: string; due: string; shopId: string | null };
const ofInvoice = ({ invoiceNumber, walkInName, customer, invoiceDate, balance, currency, shopId }: Invoice): Bill => ({
  title: `${invoiceNumber} · ${walkInName ?? customer?.customerName ?? 'Customer'}`, day: invoiceDate, due: `due ${formatMoney(balance, currency)}`, shopId,
});
const ofSupplierBill = (bill: SupplierBill): Bill => ({ title: `${bill.billNumber} · ${billSupplierName(bill)}`, day: bill.billDate, due: `to pay ${formatMoney(bill.toPay, bill.currency)}`, shopId: bill.shopId });

/** The search stands in the address, as in every list. */
function useAsked() {
  const shop = useListShop();
  return { shop, ...useListAddress({ search: 'search' }) };
}

function CustomerBills() {
  const address = useAsked();
  const list = useInvoiceList({ shopId: address.shop.shopId, unpaid: true, search: address.asked.search });
  return <Bills side="customer" list={list} billOf={ofInvoice} address={address} />;
}

function SupplierBills() {
  const address = useAsked();
  const list = useSupplierBillList({ shopId: address.shop.shopId, unpaid: true, search: address.asked.search });
  return <Bills side="supplier" list={list} billOf={ofSupplierBill} address={address} />;
}

function Bills<T extends { id: string }>({ side, list, billOf, address: { shop, asked, change, isFiltered, showAll } }: { side: PaymentSide; list: PagedList<T>; billOf: (row: T) => Bill; address: ReturnType<typeof useAsked> }) {
  const isCustomer = side === 'customer';
  return (
    <ListPage
      list={list}
      about="the unpaid bills"
      part={`${shop.shopId}${asked.search ?? ''}`}
      search={{ value: asked.search, placeholder: isCustomer ? 'Search by number, customer or mobile' : 'Search by number or supplier', onSearch: (search) => change({ search }) }}
      shown={shop.shown}
      isFiltered={isFiltered}
      onShowAll={showAll}
      empty={{ icon: 'checkmark-circle-outline', title: 'No unpaid bills', message: isCustomer ? 'Every customer bill is paid.' : 'Every supplier bill is paid.' }}
      renderItem={(row) => {
        const { title, day, due, shopId } = billOf(row);
        const about = [formatDate(day), due, shop.nameOf(shopId)].filter(Boolean).join(' · ');
        // No second page of it over the first after two taps, as `push` makes one.
        return <OpenCard title={title} about={about} hint="Records its payment" onPress={() => router.navigate(`/record-payment?side=${side}&docId=${row.id}` as Href)} />;
      }}
    />
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
