import { RefreshControl, ScrollView } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { DetailField } from '@/components/DetailField';
import { ContactRow } from '@/components/ContactRow';
import { Badge, Card, Muted, Screen, Subtitle, Title } from '@/components/ui';
import { useFieldVisibility, useSupplier } from '@/hooks/use-master-data';
import { MoneyCard } from '@/components/MoneyCard';
import { usePartyFinance } from '@/hooks/use-party-money';

export default function SupplierDetailScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = (Array.isArray(params.id) ? params.id[0] : params.id) ?? '';
  const query = useSupplier(id);
  const shows = useFieldVisibility('suppliers');
  const supplier = query.data;
  const finance = usePartyFinance('SUPPLIER', id);

  const address = supplier
    ? [supplier.street, supplier.city, supplier.state, supplier.postalCode, supplier.country].filter(Boolean).join(', ')
    : '';

  return (
    <PermissionGate permission="supplier:read">
      <Screen>
        {query.isLoading ? (
          <DetailSkeleton />
        ) : query.isError || !supplier ? (
          <ErrorState message="Could not load this supplier." onRetry={() => query.refetch()} />
        ) : (
          <ScrollView
            refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => { void query.refetch(); void finance.refetch(); }} />}
          >
            <Title>{supplier.supplierName}</Title>
            <Muted style={{ marginBottom: 12 }}>{supplier.supplierCode}</Muted>
            {!supplier.isActive ? <Badge label="INACTIVE" tone="danger" /> : null}

            <Subtitle>Contact</Subtitle>
            <Card>
              {shows('contactPerson') ? <DetailField label="Contact person" value={supplier.contactPerson || '—'} /> : null}
              {shows('phone') && supplier.phone ? <ContactRow kind="phone" value={supplier.phone} /> : null}
              {shows('email') && supplier.email ? <ContactRow kind="email" value={supplier.email} /> : null}
              {shows('street') && shows('city') ? <DetailField label="Address" value={address || '—'} /> : null}
            </Card>

            <Subtitle>Terms</Subtitle>
            <Card>
              {shows('paymentTerms') ? <DetailField label="Payment terms" value={supplier.paymentTerms || '—'} /> : null}
              {shows('taxId') ? <DetailField label="Tax ID" value={supplier.taxId || '—'} /> : null}
              {shows('vatNumber') ? <DetailField label="PAN" value={supplier.vatNumber || '—'} /> : null}
              {shows('rating') && supplier.rating != null ? <DetailField label="Rating" value={`${supplier.rating} / 5`} /> : null}
              {shows('categories') && supplier.categories?.length ? (
                <DetailField label="Categories" value={supplier.categories.join(', ')} />
              ) : null}
            </Card>

            <MoneyCard partyType="SUPPLIER" partyId={id} partyName={supplier.supplierName} />
          </ScrollView>
        )}
      </Screen>
    </PermissionGate>
  );
}
