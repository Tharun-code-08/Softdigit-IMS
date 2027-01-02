import { router, useLocalSearchParams, type Href } from 'expo-router';
import { DetailField } from '@/components/DetailField';
import { Buttons, Item, Section, Words } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { PermissionGate } from '@/components/PermissionGate';
import { Button } from '@/components/ui';
import { useActionContext } from '@/hooks/use-actions';
import { useSerialUnit } from '@/hooks/use-serials';
import { formatDate } from '@/lib/format';
import { companyToday, stampText } from '@/lib/kit/clock';
import { isWarrantyOver, serialEvent, serialStatus } from '@/lib/serial-units';

/** One unit of a product by its serial number: where it is, who bought it, until when its warranty runs, and its history. The warranty is changed on the website. */
export default function SerialNumberScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const query = useSerialUnit(id);
  const { can, usable, sees } = useActionContext();
  const open = (page: string) => router.push(page as Href);

  return (
    <PermissionGate permission="shop:read">
      <RecordPage
        query={query}
        about="this serial number"
        head={({ serial, status, product }) => ({ title: serial, statuses: [serialStatus(status)], who: `${product.productCode} ${product.description}` })}
      >
        {(unit) => {
          const { product, shop, storageLocation, receipt, customer, soldOn, warrantyEnd, notes, events } = unit;
          const pages = [
            can('product:read') && usable('products') ? { label: 'Open the product', page: `/products/${product.id}` } : null,
            receipt && can('goods_receipt:read') && sees('goods-receipts') ? { label: `Open ${receipt.grNumber}`, page: `/goods-receipts/${receipt.id}` } : null,
            customer && sees('customers') ? { label: 'Open the customer', page: `/customers/${customer.id}` } : null,
          ].filter((one) => one !== null);
          return (
            <>
              <Section>
                <DetailField label="Shop" value={[shop.shopName, storageLocation ? storageLocation.name || storageLocation.code : null].filter(Boolean).join(' · ')} />
                {customer ? <DetailField label="Sold to" value={customer.customerName} /> : null}
                {soldOn ? <DetailField label="Sold on" value={formatDate(soldOn)} /> : null}
                <DetailField label="Warranty until" value={warrantyEnd ? `${formatDate(warrantyEnd)}${isWarrantyOver(unit, companyToday()) ? ' (over)' : ''}` : null} />
                <DetailField label="Received on" value={receipt ? `${receipt.grNumber} · ${formatDate(receipt.grDate)} · ${receipt.supplierName}` : null} />
                {notes ? <DetailField label="Notes" value={notes} /> : null}
                {pages.length > 0 ? <Buttons>{pages.map(({ label, page }) => <Button key={page} label={label} variant="secondary" size="sm" fullWidth={false} onPress={() => open(page)} />)}</Buttons> : null}
              </Section>
              <Section title="History">
                {events.length === 0 ? <Words tone="muted">Nothing yet</Words> : null}
                {events.map(({ id: eventId, event, documentNumber, notes: note, createdAt }, index) => (
                  <Item key={eventId} first={index === 0}>
                    <Words tone="strong">{serialEvent(event)}</Words>
                    <Words tone="muted">{[documentNumber, note, stampText(createdAt)].filter(Boolean).join(' · ')}</Words>
                  </Item>
                ))}
              </Section>
            </>
          );
        }}
      </RecordPage>
    </PermissionGate>
  );
}
