import { router, useLocalSearchParams, type Href } from 'expo-router';
import { CompanyFieldValues } from '@/components/CompanyFieldValues';
import { ContactRow } from '@/components/ContactRow';
import { DetailField } from '@/components/DetailField';
import { Section } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { MoneyCard } from '@/components/MoneyCard';
import { PermissionGate } from '@/components/PermissionGate';
import { useActions } from '@/hooks/use-actions';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useFieldVisibility } from '@/hooks/use-field-visibility';
import { usePartyFinance } from '@/hooks/use-party-money';
import { useSupplier, type Supplier } from '@/hooks/use-suppliers';
import type { OfferedAction } from '@/lib/kit/actions';
import { SUPPLIER_ACTIONS, type SupplierAction } from '@/lib/kit/actions/supplier';
import { NOT_IN_USE } from '@/lib/supplier-form';

const addressOf = ({ street, city, state, postalCode, country }: Supplier) => [street, city, state, postalCode, country].filter(Boolean).join(', ');

/** One supplier: how to reach them, what you owe them, and what is ordered or billed next. */
export default function SupplierScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const query = useSupplier(id);
  const finance = usePartyFinance('SUPPLIER', id);
  const shows = useFieldVisibility('suppliers');
  const company = useCompanyFields('suppliers');
  const can = useActions(SUPPLIER_ACTIONS, query.data);

  function onAction({ id: action }: OfferedAction<Supplier, SupplierAction>, { id: supplierId }: Supplier) {
    if (action === 'edit') return router.push(`/suppliers/edit?id=${supplierId}` as Href);
    return router.push(`/${action === 'new-bill' ? 'supplier-bills' : 'purchase-orders'}/new?supplierId=${supplierId}` as Href);
  }

  return (
    <PermissionGate permission="supplier:read">
      <RecordPage
        query={query}
        about="this supplier"
        record={{ kind: 'supplier', id }}
        head={({ supplierName, supplierCode, isActive }) => ({ title: supplierName, statuses: isActive ? [] : [NOT_IN_USE], who: supplierCode })}
        actions={can}
        onAction={onAction}
        onPull={() => finance.refetch()}
      >
        {(supplier) => (
          <>
            <Section title="Contact">
              {shows('contactPerson') ? <DetailField label="Contact person" value={supplier.contactPerson || '—'} /> : null}
              {shows('phone') && supplier.phone ? <ContactRow kind="phone" value={supplier.phone} /> : null}
              {shows('email') && supplier.email ? <ContactRow kind="email" value={supplier.email} /> : null}
              {shows('street') && shows('city') ? <DetailField label="Address" value={addressOf(supplier) || '—'} /> : null}
            </Section>

            <Section title="Terms">
              {shows('paymentTerms') ? <DetailField label="Payment terms" value={supplier.paymentTerms || '—'} /> : null}
              {shows('taxId') ? <DetailField label="GSTIN" value={supplier.taxId || '—'} /> : null}
              {shows('vatNumber') ? <DetailField label="PAN" value={supplier.vatNumber || '—'} /> : null}
              {shows('rating') && supplier.rating != null ? <DetailField label="Rating" value={`${supplier.rating} / 5`} /> : null}
              {shows('categories') && supplier.categories?.length ? <DetailField label="Supply categories" value={supplier.categories.join(', ')} /> : null}
            </Section>

            <CompanyFieldValues own={company.own} stored={supplier.customFields} />
            <MoneyCard partyType="SUPPLIER" partyId={supplier.id} partyName={supplier.supplierName} />
          </>
        )}
      </RecordPage>
    </PermissionGate>
  );
}
