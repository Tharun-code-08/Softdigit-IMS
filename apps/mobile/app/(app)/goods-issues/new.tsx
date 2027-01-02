import { useEffect, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { CompanyFields } from '@/components/CompanyFields';
import { FormSection } from '@/components/FormSection';
import { IssueLines, IssueTypeFields } from '@/components/forms/IssueFields';
import { DayField, TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { Words } from '@/components/kit/Parts';
import { PermissionGate } from '@/components/PermissionGate';
import { QueueFoot } from '@/components/QueueFoot';
import { SelectField } from '@/components/SelectField';
import { Card, Muted } from '@/components/ui';
import { useBusinessTemplate } from '@/hooks/use-catalogue';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useRefreshGoodsIssues } from '@/hooks/use-goods-issues';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useMissingFacts } from '@/hooks/use-product-facts';
import { useQueueForm } from '@/hooks/use-queue-form';
import { useSalesOrder, useSalesOrders } from '@/hooks/use-sales-orders';
import { useSerialsOn } from '@/hooks/use-serials';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { useShopStock } from '@/hooks/use-shop-stock';
import { useAreasOfShop } from '@/hooks/use-storage-locations';
import { companyProblems } from '@/lib/company-fields';
import { describeError } from '@/lib/errors';
import {
  emptyIssue, giFormFromPayload, goodsIssueBody, goodsIssueProblems, hasOrderLines, isEmptyIssue, ISSUE_LINE_MARKS, issueLinesAsKnown, placeOfIssued, restoredIssue, sameIssueLines, stockWarning, withIssueType, withIssuingShop, withOrderLines,
  withSalesOrder, type GiFormValues, type IssueType,
} from '@/lib/goods-issue-form';
import { companyToday } from '@/lib/kit/clock';
import { hasPermission } from '@/lib/permissions';
import { READ_ONLY_MESSAGE } from '@/lib/plan-wording';
import { UNNAMED, type Facts, type SaveMode } from '@/lib/queued-form';
import { useAuthStore } from '@/store/authStore';

const NAMES = { items: 'lines', customFields: 'own', remarks: 'notes' };
const MARKS = { names: NAMES, fields: ['shopId', 'giDate', 'issueType', 'otherReason', 'notes', 'lines'], lines: { lines: ISSUE_LINE_MARKS } };
const NO_FACTS: Facts = new Map();

/**
 * Stock › New goods issue, laid out as on the web: what it is for, where it leaves from, and the items. A sales order fills in what
 * is still to be shipped. It goes out through the queue of the phone, so it can be made without a signal. `queued`: the refused
 * document that is corrected (from "Not sent yet").
 */
export default function NewGoodsIssueScreen() {
  const { queued } = useLocalSearchParams<{ queued?: string }>();
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const scope = useShopScope();
  const company = useCompanyFields('goods-issues');
  const hasSerials = useSerialsOn();
  const refreshIssues = useRefreshGoodsIssues();
  // Issuing against a sales order reads that order, which a supervisor may not. The guest house issues for use, most of the time.
  const seesSales = hasPermission(user, 'shop:read');
  const isForUse = useBusinessTemplate() === 'guest-house' || !seesSales;
  const usual: IssueType = isForUse ? 'Usage' : 'Sales Order';
  const [facts, setFacts] = useState(NO_FACTS);

  const form = useQueueForm<GiFormValues>({
    path: '/goods-issues',
    queued,
    draft: queued ? `goods-issue:queued:${queued}` : 'goods-issue',
    start: () => emptyIssue(scope.shopId, companyToday(), usual),
    isEmpty: (now) => isEmptyIssue(now, { isCorrection: queued !== undefined }),
    restore: restoredIssue,
    fromRequest: giFormFromPayload,
    complete: (now) => ({ ...now, lines: issueLinesAsKnown(now.lines, facts, hasSerials) }),
    same: { lines: sameIssueLines },
    company,
    marks: MARKS,
    placeOf: ({ lines: sent }, index) => placeOfIssued(sent, index),
    words: { kind: 'Goods issue', posted: (name) => `${name} created and posted` },
    onSaved: refreshIssues,
  });
  const { values, set, fill, fillOver, locked, isFresh, correction } = form;
  const { issueType, salesOrder, shopId, lines } = values;
  useMissingFacts(lines.filter(({ label }) => label === UNNAMED).map(({ productId }) => productId), setFacts);
  useShopOfForm(scope, { current: shopId, isFresh: form.isFresh, locked }, (id) => fillOver({ shopId: id }));

  // The settings can come after the form has opened.
  useEffect(() => {
    if (isFresh && issueType !== usual) fill(withIssueType(values, usual));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFresh, issueType, usual, fill]);

  const { areas: places } = useAreasOfShop(shopId);
  const isForOrder = issueType === 'Sales Order';
  const ordersQuery = useSalesOrders({ shopId: shopId || undefined, status: 'CONFIRMED' }, seesSales);
  const orders = (ordersQuery.data ?? []).filter((one) => !shopId || one.shopId === shopId);
  const orderQuery = useSalesOrder(isForOrder && salesOrder ? salesOrder.id : '');
  const { data: order, isFetching: isReadingOrder } = orderQuery;

  // A sales order that was just chosen fills in the lines, once: an order of a kept form has them already, with what was typed. A copy
  // on the phone can be from before something of it was shipped, so it only counts once nothing newer is on its way.
  const [toFill, setToFill] = useState<string | null>(null);
  useEffect(() => {
    if (!order || isReadingOrder || toFill !== order.id) return;
    setToFill(null);
    set((now) => withOrderLines(now, order, hasSerials));
  }, [order, isReadingOrder, toFill, hasSerials, set]);
  const lacksItems = isForOrder && salesOrder !== null && !hasOrderLines(lines);
  // Saved while they are being read, the issue would name this order and have none of its items.
  const isFilling = isReadingOrder && lacksItems;
  function chooseOrder(id: string) {
    const chosen = orders.find((one) => one.id === id);
    const isSame = id === salesOrder?.id;
    // Chosen once more: the lines have been filled in, and what was typed in them since stays.
    if (!chosen || (isSame && !lacksItems)) return;
    if (isSame) return void orderQuery.refetch().then(() => setToFill((other) => other ?? id));
    setToFill(id);
    set((now) => withSalesOrder(now, { id: chosen.id, soNumber: chosen.soNumber }));
  }

  const stock = useShopStock(shopId);

  function save(mode: SaveMode) {
    const body = goodsIssueBody(values, company.own);
    const wrong = { ...goodsIssueProblems(values, companyToday()), ...companyProblems(company, 'goods-issues', body, { own: values.own, names: NAMES }) };
    void form.save(mode, body, wrong);
  }
  function orderHint(): string | undefined {
    if (orderQuery.isError && !order) return `Could not load the items of this order. ${describeError(orderQuery.error).message}`;
    if (isReadingOrder) return 'Loading the items…';
    if (lacksItems) return 'None of its items are on this issue. Choose it again to fill them in.';
    if (ordersQuery.isError && orders.length === 0) return `Could not load the sales orders. ${describeError(ordersQuery.error).message}`;
    return ordersQuery.isSuccess && orders.length === 0 ? 'No confirmed sales orders for this shop.' : undefined;
  }

  return (
    <PermissionGate permission="goods_issue:create">
      <FormPage form={form} hidesKeyboard foot={<QueueFoot foot={form.foot} draftLabel="Save draft" postLabel="Create and post" reason={isReadOnly ? READ_ONLY_MESSAGE : isFilling ? 'Loading the items of the sales order…' : null} warning={stockWarning(values, stock.stock)} onSave={save} />}>
        {correction ? (
          <Card>
            {correction.reason && !correction.isGone ? <Words tone="strong">{correction.reason}</Words> : null}
            <Muted>{correction.isGone ? 'This document is no longer waiting to be corrected. Look in “Not sent yet”.' : 'Correct what was refused, then save. It replaces the document waiting on this phone.'}</Muted>
          </Card>
        ) : null}

        <FormSection title="Goods issue">
          <IssueTypeFields issueType={{ ...form.field('issueType'), onChange: (type) => set((now) => withIssueType(now, type as IssueType)) }} otherReason={form.field('otherReason')} seesSales={seesSales} />
          {isForOrder ? <SelectField label="Sales order" placeholder="Choose the sales order" value={salesOrder?.id ?? ''} options={orders.map(({ id, soNumber, customer }) => ({ value: id, label: soNumber, description: customer?.customerName }))} onChange={chooseOrder} hint={orderHint()} disabled={locked} /> : null}
          <DayField label="Issue date" {...form.field('giDate')} max={companyToday()} />
          <TextField label="Notes" placeholder="Optional notes for this issue" multiline {...form.field('notes')} />
        </FormSection>

        <FormSection title="From">
          {scope.shops.length > 1 || form.field('shopId').error ? (
            <SelectField label="Shop" required placeholder="Choose the shop" {...form.field('shopId')} options={scope.shops.map(({ id, shopName }) => ({ value: id, label: shopName }))} onChange={(id) => (id === shopId ? undefined : set((now) => withIssuingShop(now, id)))} />
          ) : null}
          <SelectField
            label="Storage area"
            placeholder={shopId ? 'Choose the storage area (optional)' : 'Choose a shop first'}
            value={values.storageLocation?.id ?? ''}
            options={[{ value: '', label: 'None' }, ...places.map(({ id, code, name }) => ({ value: id, label: `${code} — ${name}` }))]}
            onChange={(id) => {
              const place = places.find((one) => one.id === id);
              set({ storageLocation: place ? { id: place.id, name: place.name } : null });
            }}
            disabled={!shopId || locked}
          />
        </FormSection>

        <IssueLines
          lines={lines}
          shopId={shopId}
          stock={stock}
          error={form.field('lines').error}
          errorsOf={form.lineErrors('lines')}
          locked={locked}
          hint={lines.length > 0 ? undefined : isForOrder ? 'Choose a sales order above to fill the items, or add products below.' : undefined}
          hasBatches
          onLines={(change) => set((now) => ({ lines: change(now.lines) }))}
        />

        <CompanyFields own={company.own} value={values.own} onChange={(own) => set({ own })} errors={form.groupErrors('own')} disabled={locked} />
      </FormPage>
    </PermissionGate>
  );
}
