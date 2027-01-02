import { useRef } from 'react';
import { Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { PurchaseOrderFields } from '@/components/forms/PurchaseOrderFields';
import { EditFooter } from '@/components/kit/EditFooter';
import { FormPage } from '@/components/kit/FormPage';
import { EmptyState, Screen } from '@/components/ui';
import { useActions } from '@/hooks/use-actions';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useEditForm } from '@/hooks/use-edit-form';
import { useDropDraft } from '@/hooks/use-form-draft';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { patchPurchaseOrder, readPurchaseOrder, usePurchaseOrder, useRefreshPurchaseOrders, type PurchaseOrder } from '@/hooks/use-purchase-orders';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useShops } from '@/hooks/use-shops';
import { asSent } from '@/lib/as-sent';
import { companyProblems, ownBody } from '@/lib/company-fields';
import { PO_ALIKE, PO_LABELS, PO_SAME, purchaseOrderEntry, purchaseOrderPatch } from '@/lib/documents/purchase-order-edit';
import { describeError } from '@/lib/errors';
import { isOffered } from '@/lib/kit/actions';
import { changeHint, isCommitted, PURCHASE_ORDER_ACTIONS } from '@/lib/kit/actions/purchase-order';
import { companyToday } from '@/lib/kit/clock';
import { documentStatus } from '@/lib/kit/document-status';
import { sendOver, type Opened } from '@/lib/kit/edit-rules';
import { joinedAnswers, storedAnswers, touchedAnswers } from '@/lib/kit/own-answers';
import { rereadRecord } from '@/lib/kit/reread';
import { parsePoRemarks } from '@/lib/po-document';
import { PO_LINE_MARKS, PO_NAMES, purchaseOrderProblems, quantityPlaces, type PoEntry } from '@/lib/po-form';
import { isGuestHouse } from '@/lib/pos/till';
import { poKeys } from '@/lib/query-keys';

const formOf = (id: string) => `purchase-order-edit:${id}`;

/** Changes a purchase order that is still a draft. */
export default function ChangePurchaseOrderScreen() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  // The first PDF of an order gives it a newer version, so it is read again when the form opens.
  const query = usePurchaseOrder(id, { isFresh: true });
  const po = query.data;
  const canChange = isOffered(useActions(PURCHASE_ORDER_ACTIONS, po), 'change');
  useDropDraft(formOf(id), po !== undefined && isCommitted(po));

  if (!po) return <Screen>{query.isError ? <ErrorState message={`Could not load this purchase order. ${describeError(query.error).message}`} onRetry={() => void query.refetch()} /> : <DetailSkeleton />}</Screen>;
  if (!canChange) {
    const isOver = isCommitted(po);
    const why = isOver ? `${po.poNumber} can’t be changed any more: ${documentStatus('purchase-order', po.status).label.toLowerCase()}.` : (changeHint(po) ?? 'You can’t change purchase orders here now.');
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message={why} />
      </Screen>
    );
  }
  return (
    <>
      <Stack.Screen options={{ title: `Change ${po.poNumber}` }} />
      <ChangeForm key={po.id} po={po} />
    </>
  );
}

function ChangeForm({ po }: { po: PurchaseOrder }) {
  const { id, poNumber } = po;
  const queryClient = useQueryClient();
  const scope = useShopScope();
  const plants = useShops().data ?? [];
  const company = useCompanyFields('purchase-orders');
  const places = quantityPlaces(isGuestHouse(useMobileConfig({ passive: true }).data));
  const refreshOrders = useRefreshPurchaseOrders();
  const sent = useRef<PoEntry | null>(null);
  /** The order as it was read last. What the form has no field for, such as the shipping amount, goes back as it stands there. */
  const newest = useRef(po);
  newest.current = po;

  const openedOf = (now: PurchaseOrder): Opened<PoEntry> => ({ version: now.updatedAt, values: purchaseOrderEntry(now, storedAnswers(now.customFields)) });
  const read = async (): Promise<Opened<PoEntry>> => {
    const now = await rereadRecord(queryClient, poKeys.detail(id), () => readPurchaseOrder(id));
    if (!now) throw new Error('This purchase order is no longer there.');
    newest.current = now;
    return openedOf(now);
  };
  /** What a change sends of the order and of the company's own fields. */
  const patchOf = (typed: Partial<PoEntry>, values: PoEntry, opened: PoEntry) => ({
    ...purchaseOrderPatch(newest.current, typed, values, plants.find((plant) => plant.id === values.shopId) ?? null),
    ...ownBody(company.own, touchedAnswers(opened.own, values.own), newest.current.customFields),
  });

  const form = useEditForm<PoEntry>({
    form: formOf(id),
    opened: openedOf(po),
    read: async () => {
      const { version, values } = await read();
      return { version, values: asSent(values, sent.current, PO_ALIKE) };
    },
    send: async (change) => {
      const { typed, values, opened } = change;
      sent.current = values;
      // Made anew for each version: what somebody else has changed beside the form stays.
      await sendOver(change, { read, patch: (headers) => patchPurchaseOrder(id, patchOf(typed, values, opened.values), headers), same: PO_SAME });
    },
    what: 'purchase order',
    saved: `${poNumber} changed`,
    onSaved: () => {
      void queryClient.invalidateQueries({ queryKey: poKeys.detail(id) });
      refreshOrders();
    },
    route: `/purchase-orders/${id}` as Href,
    labels: PO_LABELS,
    names: PO_NAMES,
    lines: { lines: PO_LINE_MARKS },
    groups: ['own', 'oneTime'],
    same: PO_SAME,
    joins: { own: joinedAnswers },
    company,
  });

  function save() {
    const { values, typed, opened } = form;
    const { remarks: _remarks, ...checked } = patchOf(typed, values, opened.values);
    void form.submit({
      ...purchaseOrderProblems(values, { today: companyToday(), places }),
      // Only what is sent counts, and of the remarks what was typed: the server also keeps the fields of the printed order in them.
      ...companyProblems(company, 'purchase-orders', { ...checked, ...('remarks' in typed ? { remarks: values.remarks } : {}) }, { own: touchedAnswers(opened.values.own, values.own), stored: po.customFields, names: PO_NAMES }),
    });
  }

  const { shippingAmount } = parsePoRemarks(po.remarks).document;
  // The plant of the order stays a choice, also for somebody who works in others.
  const shops = po.shop && !scope.shops.some((shop) => shop.id === po.shopId) ? [...scope.shops, po.shop] : scope.shops;
  return (
    <FormPage form={form} hidesKeyboard foot={<EditFooter {...form.foot} label="Save changes" onSave={save} />}>
      <PurchaseOrderFields form={form} shops={shops} plants={plants} company={company} pricesIncludeTax={form.values.pricesIncludeTax === true} shipping={Number(shippingAmount) || 0} stored={po.customFields} isChange isFromQuote={Boolean(po.rfqId)} />
    </FormPage>
  );
}
