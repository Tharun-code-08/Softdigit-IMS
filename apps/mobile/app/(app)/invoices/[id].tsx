import { useState } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { AskForPayment } from '@/components/AskForPayment';
import { CompanyFieldValues } from '@/components/CompanyFieldValues';
import { DetailField } from '@/components/DetailField';
import { confirmWithoutEinvoice, EinvoiceNoticeCard, EinvoiceNumberCard } from '@/components/EinvoiceNotice';
import { OpenCard } from '@/components/kit/OpenCard';
import { Item, Section, Statuses, Words } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { StepSheet } from '@/components/kit/StepSheet';
import { PermissionGate } from '@/components/PermissionGate';
import { RefusalText } from '@/components/RefusalText';
import { SectionHeader } from '@/components/SectionHeader';
import { useActionContext, useActions } from '@/hooks/use-actions';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useRefreshInvoices } from '@/hooks/use-invoice-create';
import { askPortalAgain, emailInvoice, invoiceLines, invoiceStatuses, readInvoice, useInvoice, voidInvoice, type Invoice } from '@/hooks/use-invoices';
import { usePaper } from '@/hooks/use-paper';
import { recordPaymentRoute } from '@/hooks/use-record-payment';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useStep } from '@/hooks/use-step';
import { taxRows } from '@/lib/bill-tax';
import type { InvoicePayment } from '@/lib/documents/invoice-payments';
import { paperVersion } from '@/lib/einvoice';
import { ewayRoute, ewayTitle } from '@/lib/eway-bill';
import { formatDate, formatMoney, instantText } from '@/lib/format';
import { placeOfSupplyText } from '@/lib/gst-states';
import { canEmailInvoice, isOverdue } from '@/lib/invoice-chase';
import type { OfferedAction } from '@/lib/kit/actions';
import { ASK_PORTAL, canAskPortal, INVOICE_ACTIONS, voidedAs, voidHint, type InvoiceAction } from '@/lib/kit/actions/invoice';
import { companyToday } from '@/lib/kit/clock';
import { documentStatus } from '@/lib/kit/document-status';
import { paperOf, type HandOverKind } from '@/lib/kit/hand-over';
import { rereadRecord } from '@/lib/kit/reread';
import { hasPermission } from '@/lib/permissions';
import { methodLabel } from '@/lib/pos/till';
import { WALK_IN_CUSTOMER_CODE } from '@/lib/pos/walk-in';
import { invoiceKeys } from '@/lib/query-keys';
import { useAuthStore } from '@/store/authStore';

/** Neither a draft nor a voided bill is handed to the customer. */
const isIssued = ({ status }: Invoice) => canEmailInvoice(status);
const isWalkIn = ({ walkInName, customer }: Invoice) => Boolean(walkInName) || customer?.customerCode === WALK_IN_CUSTOMER_CODE;
const buyerOf = ({ walkInName, customer }: Invoice) => walkInName ?? customer?.customerName;

const receiptTitle = ({ number, amount }: InvoicePayment, money: (value: number) => string) => [number, money(amount)].filter(Boolean).join(' · ');
const receiptText = ({ date, method, reference }: InvoicePayment) => [formatDate(date), method ? methodLabel(method) : null, reference].filter(Boolean).join(' · ');
const receiptStatuses = ({ reversed }: InvoicePayment) => (reversed ? [documentStatus('payment', 'REVERSED')] : []);

/** One customer bill: what it charges and what is still owed, its receipts and what was made of it. It is paid, chased, credited, or voided while nothing has settled it. */
export default function InvoiceScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const query = useInvoice(id);
  const bill = query.data;
  const refreshInvoices = useRefreshInvoices();
  const step = useStep<Invoice>({ record: bill, reread: () => rereadRecord(queryClient, invoiceKeys.detail(id), () => readInvoice(id)), onChanged: refreshInvoices });
  const can = useActions(INVOICE_ACTIONS, bill);
  const now = useActionContext();
  const { own } = useCompanyFields('invoices');
  const { shops } = useShopScope();
  const [isAsking, setAsking] = useState(false);
  const [voiding, setVoiding] = useState<OfferedAction<Invoice>['step'] | null>(null);

  const paper = (kind: HandOverKind, { id: documentId, invoiceNumber: number, status, updatedAt, einvoice }: Invoice) =>
    paperOf(kind, { id: documentId, number, status, version: paperVersion({ updatedAt, status, einvoice }) }, (permission) => hasPermission(user, permission));
  // The slip of the till. The invoice itself is under "Send or print".
  const slip = usePaper(bill ? paper('pos-bill', bill) : null);

  async function printSlip({ einvoice }: Invoice) {
    if (await confirmWithoutEinvoice(einvoice)) await slip.print();
  }

  function onAction({ id: action, step: rules }: OfferedAction<Invoice, InvoiceAction>, one: Invoice) {
    slip.forgetProblem();
    switch (action) {
      case 'receive-payment':
        return router.push(recordPaymentRoute('customer', one.id) as unknown as Href);
      case 'return-goods':
        return router.push(`/returns/new?invoiceId=${one.id}` as Href);
      case 'give-credit':
        return router.push(`/credit-notes/new?invoiceId=${one.id}` as Href);
      case 'make-eway-bill':
        return router.push(`/eway-bills/new?invoiceId=${one.id}` as Href);
      case 'ask-for-payment':
        return setAsking(true);
      case 'print-receipt':
        step.clear();
        return void printSlip(one);
      case 'email':
        return rules && void step.take(one, { id: action, rules, send: (headers) => emailInvoice(one.id, headers) });
      case 'void':
        step.clear();
        return setVoiding(rules ?? null);
    }
  }

  return (
    <PermissionGate permission="shop:read">
      <RecordPage
        query={query}
        about="this invoice"
        record={{ kind: 'invoice', id }}
        head={(one) => ({ title: one.invoiceNumber, statuses: invoiceStatuses(one), who: buyerOf(one), amount: formatMoney(one.totalValue, one.currency) })}
        actions={can}
        onAction={onAction}
        step={step}
        busyAction={slip.busy ? 'print-receipt' : null}
        notes={slip.problem ? <RefusalText refusal={{ message: slip.problem, fields: {}, noAnswer: false }} /> : null}
        instead={bill ? voidHint(bill, now) : null}
        handOver={(one) => {
          if (!isIssued(one)) return null;
          const walkIn = one.customer?.customerCode === WALK_IN_CUSTOMER_CODE;
          return {
            paper: paper('invoice', one),
            whatsapp: { kind: 'invoice', documentId: one.id, customerId: walkIn ? null : (one.customer?.id ?? null), walkIn, walkInPhone: one.walkInPhone },
            before: () => confirmWithoutEinvoice(one.einvoice),
          };
        }}
      >
        {(one) => {
          const money = (value: number) => formatMoney(value, one.currency);
          const lines = invoiceLines(one);
          const shop = shops.length > 1 ? shops.find(({ id: shopId }) => shopId === one.shopId)?.shopName : undefined;
          const { customer, salesOrder, salesOrderId, ewayBills = [], creditNotes = [], payments } = one;
          return (
            <>
              {isIssued(one) ? (
                <EinvoiceNoticeCard
                  einvoice={one.einvoice}
                  again={canAskPortal(one, now) ? { onPress: () => void step.take(one, { id: 'ask-portal', rules: ASK_PORTAL, send: (headers) => askPortalAgain(one, headers) }), isBusy: step.busy === 'ask-portal', disabled: step.busy !== null } : null}
                />
              ) : null}
              <Section>
                <DetailField label="Invoice date" value={formatDate(one.invoiceDate)} />
                <DetailField label={isOverdue(one, companyToday()) ? 'Due date (overdue)' : 'Due date'} value={formatDate(one.dueDate)} />
                {shop ? <DetailField label="Shop" value={shop} /> : null}
                {one.placeOfSupply ? <DetailField label="Place of supply" value={placeOfSupplyText(one.placeOfSupply)} /> : null}
                {customer?.taxId && !isWalkIn(one) ? <DetailField label="Customer’s GSTIN" value={customer.taxId} /> : null}
                {one.currency ? <DetailField label="Currency" value={one.currency} /> : null}
                {one.voidedAt ? <DetailField label="Voided on" value={instantText(one.voidedAt)} /> : null}
                {one.voidReason ? <DetailField label="Why it was voided" value={one.voidReason} /> : null}
                {one.remarks ? <DetailField label="Remarks" value={one.remarks} /> : null}
              </Section>
              <CompanyFieldValues own={own} stored={one.customFields} />

              <Section title="Amounts">
                {one.discountAmount ? <DetailField label="Discount" value={money(one.discountAmount)} /> : null}
                {taxRows(one).map(({ label, amount }) => <DetailField key={label} label={label} value={money(amount)} />)}
                <DetailField label="Total" value={money(one.totalValue)} />
                <DetailField label="Paid" value={money(one.paidValue)} />
                {one.creditedValue ? <DetailField label="Credited" value={money(one.creditedValue)} /> : null}
                {isIssued(one) ? <DetailField label="Still owed" value={money(one.balance)} /> : null}
              </Section>

              <EinvoiceNumberCard einvoice={one.einvoice} />

              {lines.length > 0 ? (
                <Section title={`Lines (${lines.length})`}>
                  {lines.map((line, index) => (
                    <Item key={line.lineNo} first={index === 0}>
                      <Words tone="strong">{line.description || 'Line'}</Words>
                      <Words tone="muted">{`${line.quantity}${line.uom ? ` ${line.uom}` : ''} × ${money(line.unitPrice)} · GST ${line.gstRate}%`}</Words>
                      <DetailField label="Value" value={money(line.lineValue)} />
                    </Item>
                  ))}
                </Section>
              ) : null}

              {/* A walk-in buyer by their own name. The card opens the shop's record for walk-in customers. */}
              {customer && now.sees('customers') ? (
                <OpenCard
                  title={buyerOf(one) ?? 'Customer'}
                  about={one.walkInName ? ['Walk-in customer', one.walkInPhone].filter(Boolean).join(' · ') : (customer.customerCode ?? 'Customer')}
                  hint="Opens the customer"
                  onPress={() => router.push(`/customers/${customer.id}` as Href)}
                />
              ) : null}
              {salesOrderId && now.sees('sales-orders') ? <OpenCard title={salesOrder?.soNumber ?? 'Its sales order'} about="The order it bills" hint="Opens the order" onPress={() => router.push(`/sales-orders/${salesOrderId}` as Href)} /> : null}

              {ewayBills.length > 0 && now.sees('eway-bills') ? <SectionHeader title="E-way bills" count={ewayBills.length} icon="car-outline" /> : null}
              {now.sees('eway-bills') ? ewayBills.map((eway) => (
                <OpenCard
                  key={eway.id}
                  title={ewayTitle(eway)}
                  about={eway.validUpto ? `Valid until ${instantText(eway.validUpto)}` : undefined}
                  statuses={[documentStatus('eway-bill', eway.status)]}
                  hint="Opens the e-way bill"
                  onPress={() => router.push(ewayRoute({ id: eway.id, shopId: one.shopId }) as Href)}
                />
              )) : null}

              {creditNotes.length > 0 ? <SectionHeader title="Credit notes" count={creditNotes.length} icon="return-down-back-outline" /> : null}
              {creditNotes.map((note) => (
                <OpenCard
                  key={note.id}
                  title={`${note.creditNumber} · ${money(note.amount)}`}
                  about={formatDate(note.creditDate)}
                  statuses={[documentStatus('credit-note', note.status)]}
                  hint="Opens the credit note"
                  onPress={() => router.push(`/credit-notes/${note.id}` as Href)}
                />
              ))}

              {payments.length > 0 ? <SectionHeader title="Payments" count={payments.length} icon="cash-outline" /> : null}
              {/* They open where the phone has a page for them, in the menus of this person. */}
              {now.sees('payments') ? payments.map((payment) => (
                <OpenCard key={payment.id} title={receiptTitle(payment, money)} about={receiptText(payment)} statuses={receiptStatuses(payment)} hint="Opens the receipt" onPress={() => router.push(`/payments/${payment.id}` as Href)} />
              )) : payments.length > 0 ? (
                <Section>
                  {payments.map((payment, index) => (
                    <Item key={payment.id} first={index === 0}>
                      <Words tone={payment.reversed ? 'muted' : 'strong'}>{receiptTitle(payment, money)}</Words>
                      <Words tone="muted">{receiptText(payment)}</Words>
                      <Statuses statuses={receiptStatuses(payment)} />
                    </Item>
                  ))}
                </Section>
              ) : null}
            </>
          );
        }}
      </RecordPage>
      {bill && isAsking ? <AskForPayment bill={bill} onClose={() => setAsking(false)} /> : null}
      {bill && voiding ? (
        <StepSheet
          title={`Void ${bill.invoiceNumber}?`}
          text="It stays in the list, marked void. Its number is not used again. The books are corrected today."
          warning="Goods do not come back into stock."
          reason={{ hint: 'It is kept with the bill.' }}
          isDanger
          confirmLabel="Void the bill"
          step={step}
          onConfirm={(reason) => step.take(bill, { id: 'void', rules: { ...voiding, stands: voidedAs(reason, now.me.id) }, send: (headers) => voidInvoice(bill.id, reason, headers) })}
          onClose={() => setVoiding(null)}
        />
      ) : null}
    </PermissionGate>
  );
}
