import { useMemo } from 'react';
import { RefreshControl, ScrollView } from 'react-native';
import { Link, router, useLocalSearchParams, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { DetailField } from '@/components/DetailField';
import { ContactRow } from '@/components/ContactRow';
import { StatusBadge } from '@/components/StatusBadge';
import { Badge, Button, Card, ListRow, Muted, Screen, Subtitle, Title } from '@/components/ui';
import { useSectionLinks } from '@/hooks/use-apps';
import { canMakeBills, hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { useCustomer, useFieldVisibility, useInvoicesInfinite } from '@/hooks/use-master-data';
import { MoneyCard } from '@/components/MoneyCard';
import { usePartyFinance } from '@/hooks/use-party-money';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { formatCurrency, formatDate } from '@/lib/format';

export default function CustomerDetailScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = (Array.isArray(params.id) ? params.id[0] : params.id) ?? '';
  const query = useCustomer(id);
  const invoicesQuery = useInvoicesInfinite({ customerId: id || undefined });
  const shows = useFieldVisibility('customers');
  const customer = query.data;
  const invoices = useMemo(() => invoicesQuery.data?.pages.flatMap((p) => p.items) ?? [], [invoicesQuery.data]);
  // Mobile 2.2: what the customer owes comes from the server (MoneyCard), not from adding up invoices here.
  const finance = usePartyFinance('CUSTOMER', id);
  // Mobile 2.4: an invoice for this customer, where the person may make invoices.
  const invoicesOn = useSectionLinks('accounting', 'receivables').some((l) => l.id === 'invoices');
  const user = useAuthStore((s) => s.user);
  const readOnly = useReadOnlyPlan();
  const canInvoice = !readOnly && invoicesOn && canMakeBills(user);
  // Mobile 3.2: an order for this customer, and changing their details.
  const ordersOn = useSectionLinks('inventory', 'sales').some((l) => l.id === 'sales-orders');
  const canOrder = !readOnly && ordersOn && hasPermission(user, 'shop:write');
  const canWriteCustomer = !readOnly && hasPermission(user, 'shop:write');

  const address = customer
    ? [customer.street, customer.city, customer.state, customer.postalCode, customer.country].filter(Boolean).join(', ')
    : '';

  return (
    <PermissionGate permission="shop:read">
      <Screen>
        {query.isLoading ? (
          <DetailSkeleton />
        ) : query.isError || !customer ? (
          <ErrorState message="Could not load this customer." onRetry={() => query.refetch()} />
        ) : (
          <ScrollView
            refreshControl={
              <RefreshControl
                refreshing={query.isRefetching}
                onRefresh={() => {
                  void query.refetch();
                  void invoicesQuery.refetch();
                  void finance.refetch();
                }}
              />
            }
          >
            <Title>{customer.customerName}</Title>
            <Muted style={{ marginBottom: 12 }}>{customer.customerCode}</Muted>
            {!customer.isActive ? <Badge label="INACTIVE" tone="danger" /> : null}

            <Subtitle>Contact</Subtitle>
            <Card>
              {shows('phone') && customer.phone ? <ContactRow kind="phone" value={customer.phone} /> : null}
              {shows('email') && customer.email ? <ContactRow kind="email" value={customer.email} /> : null}
              {shows('street') && shows('city') ? <DetailField label="Address" value={address || '—'} /> : null}
              {customer.shop?.shopName ? <DetailField label="Shop" value={customer.shop.shopName} /> : null}
            </Card>

            <Subtitle>Tax</Subtitle>
            <Card>
              {shows('taxId') ? <DetailField label="Tax ID" value={customer.taxId || '—'} /> : null}
              {shows('pan') ? <DetailField label="PAN" value={customer.pan || '—'} /> : null}
            </Card>

            <MoneyCard partyType="CUSTOMER" partyId={id} partyName={customer.customerName} />
            {canInvoice ? (
              <Button label="New invoice" icon="add" variant="secondary" onPress={() => router.push(`/invoices/new?customerId=${id}` as Href)} />
            ) : null}
            {canOrder ? <Button label="New sales order" icon="cart-outline" variant="secondary" onPress={() => router.push(`/sales-orders/new?customerId=${id}` as Href)} /> : null}
            {canWriteCustomer ? <Button label="Edit customer" icon="create-outline" variant="ghost" onPress={() => router.push(`/customers/edit?id=${id}` as Href)} /> : null}

            <Subtitle>Recent invoices</Subtitle>
            {invoicesQuery.isError ? (
              <ErrorState message="Could not load invoices." onRetry={() => invoicesQuery.refetch()} />
            ) : invoices.length === 0 ? (
              <Card>
                <Muted>{invoicesQuery.isLoading ? 'Loading…' : 'No invoices for this customer.'}</Muted>
              </Card>
            ) : (
              <>
                {invoices.slice(0, 10).map((invoice) => (
                  <Link key={invoice.id} href={`/invoices/${invoice.id}` as Href} asChild>
                    <ListRow
                      title={invoice.invoiceNumber}
                      subtitle={`${formatDate(invoice.invoiceDate)} · ${formatCurrency(invoice.totalValue)}`}
                      right={<StatusBadge status={invoice.status} />}
                    />
                  </Link>
                ))}
              </>
            )}
          </ScrollView>
        )}
      </Screen>
    </PermissionGate>
  );
}
