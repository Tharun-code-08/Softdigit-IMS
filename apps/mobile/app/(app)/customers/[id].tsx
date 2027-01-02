import { router, useLocalSearchParams, type Href } from 'expo-router';
import { CompanyFieldValues } from '@/components/CompanyFieldValues';
import { ContactRow } from '@/components/ContactRow';
import { DetailField } from '@/components/DetailField';
import { OpenCard } from '@/components/kit/OpenCard';
import { Section } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { MoneyCard } from '@/components/MoneyCard';
import { PermissionGate } from '@/components/PermissionGate';
import { SectionHeader } from '@/components/SectionHeader';
import { Muted } from '@/components/ui';
import { useActionContext, useActions } from '@/hooks/use-actions';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useCustomer, type Customer } from '@/hooks/use-customers';
import { useFieldVisibility } from '@/hooks/use-field-visibility';
import { useInvoiceList } from '@/hooks/use-invoices';
import { usePartyFinance } from '@/hooks/use-party-money';
import { formatDate, formatMoney } from '@/lib/format';
import type { OfferedAction } from '@/lib/kit/actions';
import { CUSTOMER_ACTIONS, type CustomerAction } from '@/lib/kit/actions/customer';
import { documentStatus } from '@/lib/kit/document-status';
import { NOT_IN_USE } from '@/lib/supplier-form';

const MOST_BILLS = 10;
const addressOf = ({ street, city, state, postalCode, country }: Customer) => [street, city, state, postalCode, country].filter(Boolean).join(', ');
const PAGES: Record<CustomerAction, (id: string) => string> = {
  'new-invoice': (id) => `/invoices/new?customerId=${id}`,
  'new-order': (id) => `/sales-orders/new?customerId=${id}`,
  'new-quote': (id) => `/quotations/new?customerId=${id}`,
  edit: (id) => `/customers/edit?id=${id}`,
};

/** One customer: how to reach them, what they owe, their last bills, and what is made for them next. */
export default function CustomerScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const query = useCustomer(id);
  const finance = usePartyFinance('CUSTOMER', id);
  const shows = useFieldVisibility('customers');
  const company = useCompanyFields('customers');
  const can = useActions(CUSTOMER_ACTIONS, query.data);
  const seesBills = useActionContext().sees('invoices');
  const billList = useInvoiceList({ customerId: id || undefined });
  const bills = billList.rows.slice(0, MOST_BILLS);

  const onAction = ({ id: action }: OfferedAction<Customer, CustomerAction>, { id: customerId }: Customer) => router.push(PAGES[action](customerId) as Href);

  return (
    <PermissionGate permission="shop:read">
      <RecordPage
        query={query}
        about="this customer"
        record={{ kind: 'customer', id }}
        head={({ customerName, customerCode, isActive }) => ({ title: customerName, statuses: isActive ? [] : [NOT_IN_USE], who: customerCode })}
        actions={can}
        onAction={onAction}
        onPull={() => Promise.all([finance.refetch(), seesBills ? billList.refresh() : undefined])}
      >
        {(customer) => (
          <>
            <Section title="Contact">
              {shows('phone') && customer.phone ? <ContactRow kind="phone" value={customer.phone} /> : null}
              {shows('email') && customer.email ? <ContactRow kind="email" value={customer.email} /> : null}
              {shows('street') && shows('city') ? <DetailField label="Address" value={addressOf(customer) || '—'} /> : null}
              {customer.shop?.shopName ? <DetailField label="Shop" value={customer.shop.shopName} /> : null}
            </Section>

            {shows('taxId') || shows('pan') ? (
              <Section title="Tax">
                {shows('taxId') ? <DetailField label="GSTIN" value={customer.taxId || '—'} /> : null}
                {shows('pan') ? <DetailField label="PAN" value={customer.pan || '—'} /> : null}
              </Section>
            ) : null}

            <CompanyFieldValues own={company.own} stored={customer.customFields} />
            <MoneyCard partyType="CUSTOMER" partyId={customer.id} partyName={customer.customerName} />

            {seesBills ? <SectionHeader title="Recent invoices" icon="receipt-outline" /> : null}
            {seesBills && bills.length === 0 ? <Muted>{billList.view === 'error' ? 'Could not load the invoices. Pull down to try again.' : billList.view === 'loading' ? 'Loading…' : 'No invoices for this customer.'}</Muted> : null}
            {seesBills ? bills.map(({ id: billId, invoiceNumber, invoiceDate, totalValue, currency, status }) => (
              <OpenCard
                key={billId}
                title={invoiceNumber}
                about={`${formatDate(invoiceDate)} · ${formatMoney(totalValue, currency)}`}
                statuses={[documentStatus('invoice', status)]}
                hint="Opens the invoice"
                onPress={() => router.push(`/invoices/${billId}` as Href)}
              />
            )) : null}
          </>
        )}
      </RecordPage>
    </PermissionGate>
  );
}
