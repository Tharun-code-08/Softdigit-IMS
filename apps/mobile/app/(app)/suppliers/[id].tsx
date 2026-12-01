import { RefreshControl, ScrollView } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { DetailField } from '@/components/DetailField';
import { ContactRow } from '@/components/ContactRow';
import { Badge, Button, Card, Muted, Screen, Subtitle, Title } from '@/components/ui';
import { useFieldVisibility, useSupplier } from '@/hooks/use-master-data';
import { MoneyCard } from '@/components/MoneyCard';
import { useSectionLinks } from '@/hooks/use-apps';
import { canMakeBills, hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { usePartyFinance } from '@/hooks/use-party-money';

export default function SupplierDetailScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = (Array.isArray(params.id) ? params.id[0] : params.id) ?? '';
  const query = useSupplier(id);
  // Mobile 2.4: a bill from this supplier, where the person may record bills.
  const billsOn = useSectionLinks('accounting', 'payables').some((l) => l.id === 'supplier-bills');
  const user = useAuthStore((s) => s.user);
  const canBill = billsOn && canMakeBills(user);
  // Mobile 3.3: changing the supplier's details.
  const canEditSupplier = hasPermission(user, 'supplier:write');
  const ordersOn = useSectionLinks('inventory', 'procurement').some((l) => l.id === 'purchase-orders');
  const canOrder = ordersOn && hasPermission(user, 'purchase_order:create');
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
            {canBill ? <Button label="New bill" icon="add" variant="secondary" onPress={() => router.push(`/supplier-bills/new?supplierId=${id}` as Href)} /> : null}
            {canOrder ? <Button label="New purchase order" icon="document-text-outline" variant="secondary" onPress={() => router.push(`/purchase-orders/new?supplierId=${id}` as Href)} /> : null}
            {canEditSupplier ? <Button label="Edit supplier" icon="create-outline" variant="ghost" onPress={() => router.push(`/suppliers/edit?id=${id}` as Href)} /> : null}
          </ScrollView>
        )}
      </Screen>
    </PermissionGate>
  );
}
