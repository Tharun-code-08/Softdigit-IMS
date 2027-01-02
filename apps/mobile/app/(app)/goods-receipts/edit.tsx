import { useMemo, useState } from 'react';
import { Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { CompanyFields } from '@/components/CompanyFields';
import { confirmAction } from '@/components/ConfirmSheet';
import { DetailField } from '@/components/DetailField';
import { EditGate } from '@/components/forms/EditGate';
import { ReceiptHeadFields, ReceiptLines } from '@/components/forms/ReceiptFields';
import { EditFooter } from '@/components/kit/EditFooter';
import { FormPage } from '@/components/kit/FormPage';
import { Section, Words } from '@/components/kit/Parts';
import { PermissionGate } from '@/components/PermissionGate';
import { useActions } from '@/hooks/use-actions';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useEditForm } from '@/hooks/use-edit-form';
import { patchGoodsReceipt, readGoodsReceipt, useGoodsReceipt, useRefreshGoodsReceipts, type GoodsReceipt } from '@/hooks/use-goods-receipts';
import { useOrderToReceive } from '@/hooks/use-open-orders';
import { useMissingFacts } from '@/hooks/use-product-facts';
import { useQueuedDocuments } from '@/hooks/use-queued-documents';
import { useSerialsOn } from '@/hooks/use-serials';
import { useAreasOfShop } from '@/hooks/use-storage-locations';
import { companyProblems, ownBody } from '@/lib/company-fields';
import { RECEIPT_LABELS, RECEIPT_SAME, receiptEdit, receiptEditProblems, receiptPatch, receiptStands, type PatchRules, type ReceiptEdit } from '@/lib/documents/receipt-edit';
import { describeError } from '@/lib/errors';
import { isOffered } from '@/lib/kit/actions';
import { GOODS_RECEIPT_ACTIONS, receiptIsOver } from '@/lib/kit/actions/goods-receipt';
import { companyToday } from '@/lib/kit/clock';
import { bothChangedText, type EditChange, type Opened } from '@/lib/kit/edit-rules';
import { joinedAnswers, storedAnswers, touchedAnswers } from '@/lib/kit/own-answers';
import { rereadRecord } from '@/lib/kit/reread';
import { grKeys } from '@/lib/query-keys';
import type { Facts } from '@/lib/queued-form';
import { leftOnOrder, linesAsKnown, minusWaiting, placeOfReceived, RECEIPT_LINE_MARKS, typeFromLines, unknownProducts, waitingOnPhone, withOrderedUnits, withRestOfOrder, type OtherScan } from '@/lib/receipt-form';

const formOf = (id: string) => `goods-receipt-edit:${id}`;
const NAMES = { items: 'lines', customFields: 'own' };
const NO_FACTS: Facts = new Map();

/** Changes a draft goods receipt: what came can go on being counted against its order. */
export default function ChangeGoodsReceiptScreen() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const query = useGoodsReceipt(id, { isAnew: true });
  const can = useActions(GOODS_RECEIPT_ACTIONS, query.data);
  return (
    <PermissionGate permission="goods_receipt:create">
      <EditGate query={query} about="this goods receipt" form={formOf(id)} whyOver={receiptIsOver} isOffered={isOffered(can, 'change')}>
        {(receipt) => <ChangeReceipt receipt={receipt} />}
      </EditGate>
    </PermissionGate>
  );
}

function ChangeReceipt({ receipt }: { receipt: GoodsReceipt }) {
  const { id, grNumber, shopId, shop, supplierName, purchaseOrder, purchaseOrderId, customFields = null } = receipt;
  const isForOrder = Boolean(purchaseOrderId);
  const queryClient = useQueryClient();
  const refreshReceipts = useRefreshGoodsReceipts();
  const company = useCompanyFields('goods-receipts');
  const hasSerials = useSerialsOn();
  const storage = useAreasOfShop(shopId);
  const defaultLocationId = storage.areas.find(({ isActive }) => isActive)?.id ?? '';

  const { order, isError: isOrderMissing, error: orderError } = useOrderToReceive(purchaseOrderId ?? '');
  const queue = useQueuedDocuments();
  const orderId = order?.id ?? '';
  const waiting = useMemo(() => {
    const rows = queue.data ?? [];
    // This very draft can still wait on the phone to be posted. Counted too, it would take away its own goods.
    return waitingOnPhone(rows, orderId, rows.filter(({ documentId }) => documentId === id).map((row) => row.id));
  }, [orderId, queue.data, id]);
  const left = useMemo(() => (order ? minusWaiting(leftOnOrder(order), waiting) : null), [order, waiting]);
  const [facts, setFacts] = useState(NO_FACTS);
  /** Said, and not kept: nothing of it belongs to this receipt. */
  const [others, setOthers] = useState<OtherScan[]>([]);

  const openedReceipt = (now: GoodsReceipt): Opened<ReceiptEdit> => ({ version: now.updatedAt, values: receiptEdit(now, storedAnswers(now.customFields), { hasSerials }) });
  async function read(): Promise<Opened<ReceiptEdit>> {
    const now = await rereadRecord(queryClient, grKeys.detail(id), () => readGoodsReceipt(id));
    if (!now) throw new Error('This goods receipt is no longer there.');
    return openedReceipt(now);
  }
  const rules: PatchRules = { isForOrder, defaultLocationId };

  const form = useEditForm<ReceiptEdit>({
    form: formOf(id),
    opened: openedReceipt(receipt),
    read,
    send: (change) => patchGoodsReceipt(id, bodyOf(change)),
    askFirst: (clashes) => confirmAction({ title: 'Save over it?', message: `Somebody changed this goods receipt while you were typing.${bothChangedText(clashes, RECEIPT_LABELS)}`, confirmLabel: 'Save my changes', cancelLabel: 'Back' }),
    what: 'goods receipt',
    saved: `${grNumber} changed. It is still a draft: post it to update the stock.`,
    onSaved: () => {
      refreshReceipts();
      void queryClient.invalidateQueries({ queryKey: grKeys.detail(id) });
    },
    route: `/goods-receipts/${id}` as Href,
    labels: RECEIPT_LABELS,
    company,
    names: NAMES,
    lines: { lines: RECEIPT_LINE_MARKS },
    groups: ['own'],
    placeOf: ({ lines: sent }, index) => placeOfReceived(sent, index, isForOrder),
    same: RECEIPT_SAME,
    joins: { own: joinedAnswers },
    stands: receiptStands(rules),
  });
  const { values, typed, opened, locked } = form;

  // The rest of the order stands below what came, empty. It is no change, and goes along with the first one.
  const all = useMemo(() => (order && left ? withRestOfOrder(withOrderedUnits(values.lines, order), order, left) : values.lines), [values.lines, order, left]);
  const known = useMemo(() => linesAsKnown(all, { facts, hasSerials, left }), [all, facts, hasSerials, left]);
  useMissingFacts(unknownProducts(known), setFacts);

  /** Only what was changed. */
  function bodyOf({ typed: changed, values: now, opened: before }: EditChange<ReceiptEdit>) {
    const lines = changed.lines && linesAsKnown(changed.lines, { facts, hasSerials, left });
    return {
      ...receiptPatch({ ...changed, ...(lines ? { lines } : {}) }, { ...rules, ...(lines && left ? { receiptType: typeFromLines(lines, left) } : {}) }),
      ...ownBody(company.own, touchedAnswers(before.values.own, now.own), customFields),
    };
  }
  function save() {
    const own = touchedAnswers(opened.values.own, values.own);
    void form.submit({
      ...receiptEditProblems({ shopId, supplierName }, { grDate: values.grDate, lines: known }, { today: companyToday(), isForOrder, hasPlace: defaultLocationId !== '', isLineChanged: typed.lines !== undefined }),
      // The server asks for every field of the company's own at each save.
      ...companyProblems(company, 'goods-receipts', bodyOf(form), { own, stored: customFields, names: NAMES }),
    });
  }

  return (
    <>
      <Stack.Screen options={{ title: `Change ${grNumber}` }} />
      <FormPage form={form} hidesKeyboard foot={<EditFooter {...form.foot} label="Save changes" onSave={save} />}>
        <Section title={supplierName}>
          <DetailField label="Shop" value={shop?.shopName} />
          {purchaseOrder ? <DetailField label="Purchase order" value={purchaseOrder.poNumber} /> : null}
          {isForOrder && isOrderMissing ? <Words>{`Nothing can be scanned here, as the purchase order could not be loaded. ${describeError(orderError).message}`}</Words> : null}
          <Words tone="muted">To receive for another shop or order, delete this draft and make a new one.</Words>
        </Section>
        <ReceiptHeadFields supplierRef={form.field('supplierRef')} grDate={form.field('grDate')} remarks={form.field('remarks')} />
        <ReceiptLines
          lines={known}
          others={others}
          order={isForOrder ? { left, waiting } : null}
          shopId={shopId}
          storage={storage}
          error={form.field('lines').error}
          errorsOf={form.lineErrors('lines')}
          locked={locked}
          looks={form.looks}
          onLines={(next) => form.set({ lines: next })}
          onOthers={setOthers}
        />
        <CompanyFields own={company.own} value={values.own} stored={customFields} onChange={(own) => form.set({ own })} errors={form.groupErrors('own')} disabled={locked} />
      </FormPage>
    </>
  );
}
