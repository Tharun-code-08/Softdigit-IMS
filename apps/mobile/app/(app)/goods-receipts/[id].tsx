import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { AuditInfo } from '@/components/AuditInfo';
import { CompanyFieldValues } from '@/components/CompanyFieldValues';
import { DetailField } from '@/components/DetailField';
import { OpenCard } from '@/components/kit/OpenCard';
import { Item, Section, Words } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { PermissionGate } from '@/components/PermissionGate';
import { SectionHeader } from '@/components/SectionHeader';
import { useActionContext, useActions } from '@/hooks/use-actions';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { deleteGoodsReceipt, postGoodsReceipt, readGoodsReceipt, useGoodsReceipt, useRefreshGoodsReceipts, type GoodsReceipt } from '@/hooks/use-goods-receipts';
import { useStep } from '@/hooks/use-step';
import { formatCurrency, formatDate, humanizeCode, instantText } from '@/lib/format';
import type { OfferedAction } from '@/lib/kit/actions';
import { GOODS_RECEIPT_ACTIONS, type GoodsReceiptAction } from '@/lib/kit/actions/goods-receipt';
import { documentStatus } from '@/lib/kit/document-status';
import { paperOf } from '@/lib/kit/hand-over';
import { rereadRecord } from '@/lib/kit/reread';
import { hasPermission } from '@/lib/permissions';
import { grKeys } from '@/lib/query-keys';
import { explainExpiry } from '@/lib/queued-form';
import { useAuthStore } from '@/store/authStore';

/** One goods receipt: post it, change or delete it while it is a draft, make the supplier's bill of it, or send goods of it back. */
export default function GoodsReceiptScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const query = useGoodsReceipt(id);
  const company = useCompanyFields('goods-receipts');
  const refreshReceipts = useRefreshGoodsReceipts();
  const step = useStep<GoodsReceipt>({ record: query.data, reread: () => rereadRecord(queryClient, grKeys.detail(id), () => readGoodsReceipt(id)), onChanged: refreshReceipts });
  const actions = useActions(GOODS_RECEIPT_ACTIONS, query.data);
  const seesBills = useActionContext().sees('supplier-bills');

  function leave(_result: unknown, isHere: boolean) {
    if (!isHere) return;
    if (router.canGoBack()) router.back();
    else router.replace('/goods-receipts' as Href);
  }

  async function onAction({ id: action, step: rules }: OfferedAction<GoodsReceipt, GoodsReceiptAction>, receipt: GoodsReceipt) {
    if (action === 'make-bill') return router.push(`/supplier-bills/from-receipt?grId=${receipt.id}` as Href);
    if (action === 'return-to-supplier') return router.push(`/supplier-returns/new?grId=${receipt.id}` as Href);
    if (action === 'change') return router.push(`/goods-receipts/edit?id=${receipt.id}` as Href);
    if (action === 'print-labels') return router.push(`/barcode-print?grId=${receipt.id}` as Href);
    if (!rules) return;
    if (action === 'delete') return void (await step.take(receipt, { id: action, rules, send: (headers) => deleteGoodsReceipt(receipt.id, headers), onDone: leave }));
    const end = await step.take(receipt, { id: action, rules, send: (headers) => postGoodsReceipt(receipt.id, headers) });
    if (end.end !== 'refused') return;
    const explained = explainExpiry(end.refusal.message);
    if (explained !== end.refusal.message) step.refuse(explained);
  }

  return (
    <PermissionGate permission="goods_receipt:read">
      <RecordPage
        query={query}
        about="this goods receipt"
        record={{ kind: 'goods-receipt', id }}
        head={({ grNumber, status, supplierName, totalValue }) => ({ title: grNumber, statuses: [documentStatus('goods-receipt', status)], who: supplierName, amount: formatCurrency(totalValue) })}
        actions={actions}
        onAction={(action, receipt) => void onAction(action, receipt)}
        step={step}
        handOver={({ id: documentId, grNumber: number, status, updatedAt }) => ({ paper: paperOf('goods-receipt', { id: documentId, number, status, version: updatedAt }, (permission) => hasPermission(user, permission)) })}
      >
        {({ grDate, shop, receiptType, receiptSource, purchaseOrder, supplierRef, remarks, postedAt, items, supplierBills = [], customFields, createdAt, updatedAt }) => (
          <>
            <Section>
              <DetailField label="Receipt date" value={formatDate(grDate)} />
              <DetailField label="Shop" value={shop?.shopName} />
              <DetailField label="Receipt type" value={humanizeCode(receiptType)} />
              <DetailField label="Source" value={humanizeCode(receiptSource)} />
              {purchaseOrder ? <DetailField label="Purchase order" value={purchaseOrder.poNumber} /> : null}
              {supplierRef ? <DetailField label="Supplier’s reference" value={supplierRef} /> : null}
              {remarks ? <DetailField label="Remarks" value={remarks} /> : null}
              {postedAt ? <DetailField label="Posted" value={instantText(postedAt)} /> : null}
            </Section>

            <Section title={`Items (${items.length})`}>
              {items.map(({ id: lineId, product, quantity, uom, purchaseRate, lineValue, batchNumber, expiryDate }, index) => (
                <Item key={lineId} first={index === 0}>
                  <Words tone="strong">{product.description}</Words>
                  <Words tone="muted">{[product.productCode, `${quantity} ${uom} × ${formatCurrency(purchaseRate)}`].filter(Boolean).join(' · ')}</Words>
                  <DetailField label="Value" value={formatCurrency(lineValue)} />
                  {batchNumber ? <DetailField label="Batch" value={batchNumber} /> : null}
                  {expiryDate ? <DetailField label="Expiry date" value={formatDate(expiryDate)} /> : null}
                </Item>
              ))}
            </Section>

            <CompanyFieldValues own={company.own} stored={customFields} />

            {supplierBills.length > 0 ? <SectionHeader title="Supplier bills" count={supplierBills.length} icon="document-text-outline" /> : null}
            {supplierBills.map(({ id: billId, billNumber, billDate, status, totalValue }) => (seesBills ? (
              <OpenCard
                key={billId}
                title={`${billNumber} · ${formatCurrency(totalValue)}`}
                about={formatDate(billDate)}
                statuses={[documentStatus('supplier-bill', status)]}
                hint="Opens the bill"
                onPress={() => router.push(`/supplier-bills/${billId}` as Href)}
              />
            ) : (
              <Section key={billId}><DetailField label={billNumber} value={`${formatCurrency(totalValue)} · ${documentStatus('supplier-bill', status).label}`} /></Section>
            )))}
            <AuditInfo createdAt={createdAt} updatedAt={updatedAt} />
          </>
        )}
      </RecordPage>
    </PermissionGate>
  );
}
