import { useMemo } from 'react';
import { RefreshControl, ScrollView } from 'react-native';
import { Link, useLocalSearchParams, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { DetailField } from '@/components/DetailField';
import { ContactRow } from '@/components/ContactRow';
import { StatusBadge } from '@/components/StatusBadge';
import { Badge, Card, ListRow, Muted, Screen, Subtitle, Title } from '@/components/ui';
import { invoiceBalance, useCustomer, useFieldVisibility, useInvoicesInfinite } from '@/hooks/use-master-data';
import { formatCurrency, formatDate } from '@/lib/format';

export default function CustomerDetailScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = (Array.isArray(params.id) ? params.id[0] : params.id) ?? '';
  const query = useCustomer(id);
  const invoicesQuery = useInvoicesInfinite({ customerId: id || undefined });
  const shows = useFieldVisibility('customers');
  const customer = query.data;
  const invoices = useMemo(() => invoicesQuery.data?.pages.flatMap((p) => p.items) ?? [], [invoicesQuery.data]);
  const outstanding = invoices
    .filter((invoice) => invoice.status !== 'VOID' && invoice.status !== 'DRAFT')
    .reduce((sum, invoice) => sum + invoiceBalance(invoice), 0);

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

            <Subtitle>Invoices</Subtitle>
            {invoicesQuery.isError ? (
              <ErrorState message="Could not load invoices." onRetry={() => invoicesQuery.refetch()} />
            ) : invoices.length === 0 ? (
              <Card>
                <Muted>{invoicesQuery.isLoading ? 'Loading…' : 'No invoices for this customer.'}</Muted>
              </Card>
            ) : (
              <>
                <Card>
                  <DetailField label="Outstanding" value={formatCurrency(outstanding)} />
                </Card>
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
