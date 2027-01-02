import { useState } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DetailField } from '@/components/DetailField';
import { EwayCancelSheet, EwayNumberSheet, EwayTransportSheet, EwayVehicleSheet } from '@/components/EwayBillSheets';
import { OpenCard } from '@/components/kit/OpenCard';
import { Item, Section, Words } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { PermissionGate } from '@/components/PermissionGate';
import { useActionContext, useActions } from '@/hooks/use-actions';
import { ewayKeys, generateEwayBill, readEwayBill, useEwayBill, useRefreshEwayBills, type EwayBill } from '@/hooks/use-eway-bills';
import { useStep } from '@/hooks/use-step';
import { ewayParty, ewayTitle } from '@/lib/eway-bill';
import { formatCurrency, formatDate } from '@/lib/format';
import type { OfferedAction } from '@/lib/kit/actions';
import { EWAY_BILL_ACTIONS, ewayHint, type EwayBillAction } from '@/lib/kit/actions/eway-bill';
import { ID } from '@/lib/kit/address';
import { stampText } from '@/lib/kit/clock';
import { documentStatus } from '@/lib/kit/document-status';
import { paperOf } from '@/lib/kit/hand-over';
import { rereadRecord } from '@/lib/kit/reread';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

const together = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(', ');

/**
 * An e-way bill. A draft is generated on the GST portal when the shop's connection to it can, and its number from ewaybillgst.gov.in can
 * always be recorded by hand. One generated through the portal has its vehicle changed and is cancelled there. The server looks for it only in
 * its own shop, which the address names.
 */
export default function EwayBillScreen() {
  const { id = '', shop = '' } = useLocalSearchParams<{ id: string; shop?: string }>();
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const named = ID.test(shop) ? shop : null;
  const query = useEwayBill(id, named);
  const bill = query.data;
  const refreshBills = useRefreshEwayBills();
  const step = useStep<EwayBill>({ record: bill, reread: () => rereadRecord(queryClient, ewayKeys.detail(id), () => readEwayBill(id, bill?.shopId ?? named)), onChanged: refreshBills });
  const can = useActions(EWAY_BILL_ACTIONS, bill);
  const now = useActionContext();
  const [open, setOpen] = useState<OfferedAction<EwayBill, EwayBillAction> | null>(null);
  const close = () => setOpen(null);

  function onAction(action: OfferedAction<EwayBill, EwayBillAction>, one: EwayBill) {
    if (action.id === 'generate') return action.step && void step.take(one, { id: action.id, rules: action.step, send: (headers) => generateEwayBill(one, headers) });
    step.clear();
    setOpen(action);
  }
  const shared = bill && open?.step ? { bill, step, rules: open.step, onClose: close } : null;

  return (
    <PermissionGate permission="shop:read">
      <RecordPage
        query={query}
        about="this e-way bill"
        record={{ kind: 'eway-bill', id }}
        head={(one) => ({ title: ewayTitle(one), statuses: [documentStatus('eway-bill', one.status)], who: ewayParty(one), amount: formatCurrency(one.totalValue) })}
        actions={can}
        onAction={onAction}
        step={step}
        instead={bill ? ewayHint(bill, now) : null}
        handOver={({ id: documentId, ewayBillNumber: number, status, updatedAt, shopId }) => {
          const paper = paperOf('eway-bill', { id: documentId, number, status, version: updatedAt ?? status }, (permission) => hasPermission(user, permission));
          return { paper: paper && { ...paper, shopId } };
        }}
      >
        {(one) => {
          const { invoiceId, deliveryNoteId, items = [] } = one;
          return (
            <>
              <Section>
                <DetailField label="Document" value={`${one.documentNumber} · ${formatDate(one.documentDate)}`} />
                <DetailField label="To" value={together(one.toName, one.toPlace, one.toPincode)} />
                <DetailField label="From" value={together(one.fromName, one.fromPlace)} />
                <DetailField label="Vehicle" value={one.vehicleNumber || 'Not given yet'} />
                <DetailField label="Distance" value={one.distanceKm ? `${one.distanceKm} km` : 'Not given yet'} />
                {one.transporterName || one.transporterGstin ? <DetailField label="Transporter" value={together(one.transporterName, one.transporterGstin)} /> : null}
                {one.generatedAt ? <DetailField label="Generated" value={stampText(one.generatedAt)} /> : null}
                {one.validUpto ? <DetailField label="Valid until" value={stampText(one.validUpto)} /> : null}
                {one.cancelReason ? <DetailField label="Why it was cancelled" value={one.cancelReason} /> : null}
              </Section>

              {invoiceId && now.sees('invoices') ? (
                <OpenCard title={one.invoice?.invoiceNumber ?? one.documentNumber} about="The customer bill it is for" hint="Opens the customer bill" onPress={() => router.push(`/invoices/${invoiceId}` as Href)} />
              ) : deliveryNoteId && now.sees('delivery-notes') ? (
                <OpenCard title={one.documentNumber} about="The delivery note it is for" hint="Opens the delivery note" onPress={() => router.push(`/delivery-notes/${deliveryNoteId}` as Href)} />
              ) : null}

              <Section title={`Goods (${items.length})`}>
                {items.map(({ id: itemId, productName, quantity, unit, hsnCode, total }, index) => (
                  <Item key={itemId} first={index === 0}>
                    <Words tone="strong">{productName}</Words>
                    <Words tone="muted">{[`${Number(quantity)} ${unit}`, hsnCode?.trim() ? `HSN ${hsnCode}` : 'No HSN code'].join(' · ')}</Words>
                    <DetailField label="Value" value={formatCurrency(total)} />
                  </Item>
                ))}
              </Section>
            </>
          );
        }}
      </RecordPage>
      {shared && open?.id === 'record-number' ? <EwayNumberSheet {...shared} /> : null}
      {shared && open?.id === 'change-vehicle' ? <EwayVehicleSheet {...shared} /> : null}
      {shared && open?.id === 'cancel' ? <EwayCancelSheet {...shared} /> : null}
      {bill && open?.id === 'change-transport' ? <EwayTransportSheet bill={bill} onClose={close} /> : null}
    </PermissionGate>
  );
}
