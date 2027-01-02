import { useCallback } from 'react';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DetailField } from '@/components/DetailField';
import { OpenCard } from '@/components/kit/OpenCard';
import { Item, Section, Words } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { PermissionGate } from '@/components/PermissionGate';
import { ReturnPhotos } from '@/components/ReturnPhotos';
import { Button, Muted } from '@/components/ui';
import { useActionContext, useActions } from '@/hooks/use-actions';
import { useStep } from '@/hooks/use-step';
import {
  acknowledgeSupplierReturn, cancelSupplierReturn, emailSupplierReturnAgain, postSupplierReturnNow, readSupplierReturn, srKeys, submitSupplierReturn, useRefreshSupplierReturns, useSupplierReturn, type SupplierReturn,
} from '@/hooks/use-supplier-returns';
import { formatCurrency, formatDate } from '@/lib/format';
import { isOffered, type OfferedAction } from '@/lib/kit/actions';
import { hasEmail, SUPPLIER_RETURN_ACTIONS, takesPhotos, type SupplierReturnAction } from '@/lib/kit/actions/supplier-return';
import { documentStatus } from '@/lib/kit/document-status';
import { paperOf } from '@/lib/kit/hand-over';
import { rereadRecord } from '@/lib/kit/reread';
import { hasPermission } from '@/lib/permissions';
import { reasonLabel } from '@/lib/supplier-return';
import { useAuthStore } from '@/store/authStore';

const SEND: Record<SupplierReturnAction, (id: string, headers: Record<string, string>) => Promise<unknown>> = {
  submit: submitSupplierReturn, acknowledge: acknowledgeSupplierReturn, post: postSupplierReturnNow, 'email-again': emailSupplierReturnAgain, cancel: cancelSupplierReturn,
};

/**
 * A supplier return: its lines and photos of the goods. It is emailed to the supplier, and the goods leave stock once they accept
 * it. One that is from no goods receipt can also be posted at once.
 */
export default function SupplierReturnScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const query = useSupplierReturn(id);
  const record = query.data;
  const refreshReturns = useRefreshSupplierReturns();
  const reread = () => rereadRecord(queryClient, srKeys.detail(id), () => readSupplierReturn(id));
  const step = useStep<SupplierReturn>({ record, reread, onChanged: refreshReturns });
  const can = useActions(SUPPLIER_RETURN_ACTIONS, record);
  const now = useActionContext();
  // Read again on coming back, so that an address just added is seen.
  const { refetch } = query;
  useFocusEffect(useCallback(() => void refetch({ cancelRefetch: false }), [refetch]));

  // It can be cancelled as long as it can be changed, and by the same people.
  const isOpen = isOffered(can, 'cancel');
  const withoutEmail = isOpen && record?.supplier && !hasEmail(record) ? record.supplier : null;

  function onAction({ id: action, step: rules }: OfferedAction<SupplierReturn, SupplierReturnAction>, now: SupplierReturn) {
    if (rules) void step.take(now, { id: action, rules, send: (headers) => SEND[action](now.id, headers) });
  }

  return (
    <PermissionGate permission="shop:read">
      <RecordPage
        query={query}
        about="this supplier return"
        record={{ kind: 'supplier-return', id }}
        head={({ returnNumber, status, supplier: to, totalValue }) => ({ title: returnNumber, statuses: [documentStatus('supplier-return', status)], who: to?.supplierName, amount: formatCurrency(totalValue) })}
        actions={can}
        onAction={onAction}
        step={step}
        notes={
          withoutEmail ? (
            <>
              <Muted>The supplier has no email address, so this return cannot be emailed. Add one first.</Muted>
              {hasPermission(user, 'supplier:write') ? <Button label="Add the supplier’s email" icon="create-outline" variant="secondary" size="sm" onPress={() => router.push(`/suppliers/edit?id=${withoutEmail.id}` as Href)} /> : null}
            </>
          ) : null
        }
        handOver={({ id: documentId, returnNumber: number, status, updatedAt }) => ({ paper: paperOf('supplier-return', { id: documentId, number, status, version: updatedAt ?? status }, (permission) => hasPermission(user, permission)) })}
      >
        {(one) => (
          <>
            <Section>
              <DetailField label="Return date" value={formatDate(one.returnDate)} />
              {one.shop?.shopName ? <DetailField label="Shop" value={one.shop.shopName} /> : null}
              {one.supplierRef ? <DetailField label="Supplier’s reference" value={one.supplierRef} /> : null}
              {one.remarks ? <DetailField label="Remarks" value={one.remarks} /> : null}
            </Section>

            <Section title={`Items (${one.items?.length ?? 0})`}>
              {(one.items ?? []).map(({ id: itemId, product, quantity, reasonCode, serialNumbers }, index) => (
                <Item key={itemId} first={index === 0}>
                  <Words tone="strong">{product ? `${product.productCode} — ${product.description}` : 'Item'}</Words>
                  <Words tone="muted">{`${Number(quantity)} · ${reasonLabel(reasonCode)}`}</Words>
                  {serialNumbers?.length ? <Words tone="muted">{`Serials: ${serialNumbers.join(', ')}`}</Words> : null}
                </Item>
              ))}
            </Section>

            <ReturnPhotos record={one} isEditable={isOpen && takesPhotos(one)} reread={reread} />

            {one.goodsReceipt ? (
              now.sees('goods-receipts')
                ? <OpenCard title={one.goodsReceipt.grNumber} about="The goods receipt it is from" hint="Opens the goods receipt" onPress={() => router.push(`/goods-receipts/${one.goodsReceipt?.id}` as Href)} />
                : <Section><DetailField label="Goods receipt" value={one.goodsReceipt.grNumber} /></Section>
            ) : null}
          </>
        )}
      </RecordPage>
    </PermissionGate>
  );
}
