import { useEffect, useRef } from 'react';
import type { Href } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { PurchaseOrderFields } from '@/components/forms/PurchaseOrderFields';
import { WebsiteOnly } from '@/components/forms/WebsiteOnly';
import { FormPage } from '@/components/kit/FormPage';
import { Section, Words } from '@/components/kit/Parts';
import { SaveFooter } from '@/components/SaveFooter';
import { showToast } from '@/components/Toast';
import { Button, EmptyState, Screen } from '@/components/ui';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useCreateForm } from '@/hooks/use-create-form';
import { useInsteadOfForm } from '@/hooks/use-instead-of-form';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { askOrderedMeanwhile, useOrderSeed } from '@/hooks/use-order-seed';
import { postPurchaseOrder, useRefreshPurchaseOrders, type PurchaseOrder } from '@/hooks/use-purchase-orders';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { useShops } from '@/hooks/use-shops';
import { useSupplier } from '@/hooks/use-suppliers';
import { usePricesIncludeTax } from '@/hooks/use-tax-pricing';
import { companyProblems, ownBody, websiteOnly } from '@/lib/company-fields';
import { companyToday } from '@/lib/kit/clock';
import { useIsOnline } from '@/lib/network';
import { lowStockSeen, ORDERED_MEANWHILE } from '@/lib/order-seed';
import { hasPermission } from '@/lib/permissions';
import {
  emptyPurchaseOrder, isEmptyPurchaseOrder, lineFromProduct, PO_LINE_MARKS, PO_NAMES, poLineProblems, purchaseOrderBody, purchaseOrderProblems, quantityPlaces, restorePoDraft, sendProblems, unseenLine, withMost, type PoEntry, type PoLineDraft,
} from '@/lib/po-form';
import { isGuestHouse } from '@/lib/pos/till';
import { sendOnOpening } from '@/lib/purchase-order-actions';
import { useAuthStore } from '@/store/authStore';

type Body = Parameters<typeof postPurchaseOrder>[0];
/** How much of each line of the quote request can still be ordered from the quote, by the id of that line. */
type Left = ReadonlyMap<string, number>;

/** An order that is made from a supplier's quote: whom it goes to, for which shop and what can be on it are settled. */
export type QuotedOrder = {
  quoteId: string;
  starts: Pick<PoEntry, 'shopId' | 'supplier' | 'rfqId' | 'lines'>;
  left: Left;
  /** Above the fields: "From RFQ-0012, quote of Sri Traders". */
  title: string;
  notes: readonly string[];
  /** Why nothing can be ordered from it any more, or null. */
  over: string | null;
  /** Why nothing of it can be ordered on the phone just now. What is half typed stays. */
  notHere: string | null;
  /** Reads anew what is left, after a refusal. */
  reread: () => Promise<Left>;
};

const GOES_ON = { over: null, isOffered: true, notHere: '' };

/**
 * A new purchase order, with the fields of the web. It is saved once as a draft. The fields that the printed order needs are stored the way the web stores them,
 * so an order made here reads the same there. (PO Priority is on the web form and never saved there, so it is not here.) "Save and send" also confirms it and
 * emails it to the supplier: its page does that, so that what became of each step stands there.
 */
export function NewPurchaseOrder({ supplierId = '', quote }: {
  /** That of the page it was opened from. */
  supplierId?: string;
  quote?: QuotedOrder;
}) {
  const user = useAuthStore((s) => s.user);
  const isOnline = useIsOnline();
  const scope = useShopScope();
  // Its address is where the goods go, and its contact stands on the printed order.
  const plants = useShops().data ?? [];
  const isMrp = usePricesIncludeTax();
  // A quote says nothing of GST, so it is added on top.
  const pricesIncludeTax = quote ? false : isMrp;
  const company = useCompanyFields('purchase-orders');
  const places = quantityPlaces(isGuestHouse(useMobileConfig({ passive: true }).data));
  const isOnce = useServerCan('order-once');
  const refreshOrders = useRefreshPurchaseOrders();
  const addressOf = (shopId: string) => plants.find(({ id }) => id === shopId)?.address?.trim() ?? '';
  /** "Save and send" was tapped, and not "Save draft". */
  const isToSend = useRef(false);

  const form = useCreateForm<PoEntry, Body, PurchaseOrder>({
    form: quote ? `purchase-order-quote:${quote.quoteId}` : 'purchase-order-new',
    start: () => {
      const shopId = quote?.starts.shopId ?? scope.shopId;
      return { ...emptyPurchaseOrder({ shopId, today: companyToday(), requisitioner: user?.name ?? '', address: addressOf(shopId) }), ...quote?.starts };
    },
    isEmpty: isEmptyPurchaseOrder,
    restore: restorePoDraft,
    send: postPurchaseOrder,
    route: (id) => `/purchase-orders/${id}` as Href,
    what: 'purchase order',
    saved: (po) => `${po?.poNumber ?? 'The purchase order'} is saved as a draft`,
    onSaved: (id, po, isHere) => {
      refreshOrders();
      if (!isToSend.current) return;
      isToSend.current = false;
      // Found by asking, or the person has gone on meanwhile: then it is theirs to send.
      if (po && isHere) sendOnOpening(id);
      else showToast(`${po?.poNumber ?? 'The purchase order'} is saved as a draft. Send it from the order.`);
    },
    names: PO_NAMES,
    lines: { lines: PO_LINE_MARKS },
    groups: ['own', 'oneTime'],
    company,
  });
  const { values, isFresh, fill } = form;
  const { shopId, supplier, deliveryAddress } = values;
  const lines = quote ? withMost(values.lines, quote.left) : values.lines;
  // With the shop goes its address, as long as nothing is typed.
  useShopOfForm(scope, { current: shopId, isFresh, locked: form.locked, isGiven: quote !== undefined }, (id) => form.fillOver({ shopId: id, ...(isFresh ? { deliveryAddress: addressOf(id) } : {}) }));

  // The address of the shop, once it is known, and as long as nobody has written another one.
  const shopAddress = addressOf(shopId);
  const { isReady, locked } = form;
  useEffect(() => {
    if (isReady && !locked && shopAddress && !deliveryAddress.trim()) fill({ deliveryAddress: shopAddress });
    // Once for each shop: an address that somebody takes out stays out.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady, shopId, shopAddress]);

  // Opened from a supplier's page: that supplier, unless something is in the form already.
  const { data: linked } = useSupplier(supplierId);
  useEffect(() => {
    if (isFresh && linked) fill({ supplier: { id: linked.id, supplierName: linked.supplierName } });
  }, [isFresh, linked, fill]);
  const { data: chosen } = useSupplier(supplier?.id ?? '');

  // Opened from what is low: those products, at the price, the unit and the GST that each has now.
  const adding = useOrderSeed<PoLineDraft, PoEntry>({
    kind: quote ? null : 'order',
    form,
    what: 'purchase order',
    line: (product, { quantity, onTheWay, seen }, forShop) => ({ ...lineFromProduct(product, forShop, `low-${product.id}`), orderQty: String(quantity), onTheWay, seen }),
    begin: (seed) => ({ supplier: seed.supplier, deliveryAddress: addressOf(seed.shopId) }),
  });
  const instead = useInsteadOfForm(form, quote ? { over: quote.over, isOffered: quote.notHere === null, notHere: quote.notHere ?? '' } : GOES_ON);

  if (!hasPermission(user, 'purchase_order:create')) return <Screen><EmptyState icon="lock-closed-outline" message="Your role can’t make purchase orders." /></Screen>;
  const elsewhere = websiteOnly(company, 'purchase-orders', { hasQuote: quote !== undefined });
  // An unfinished save keeps its way out.
  if (elsewhere && !form.save.unknown) return <WebsiteOnly message={elsewhere} path="/purchase-orders/new" />;
  if (instead) return <Screen><EmptyState icon="checkmark-done-outline" message={instead} /></Screen>;

  // Sending confirms the order, which needs the right to approve it, as on the web.
  const canSend = hasPermission(user, 'purchase_order:approve');

  /** `isSure`: the person has said so a moment ago. */
  async function save(isSending: boolean, sent: PoLineDraft[] = lines, isSure = false): Promise<void> {
    const priced = { ...values, lines: sent, pricesIncludeTax };
    const body: Body = { ...purchaseOrderBody(priced, plants.find(({ id }) => id === shopId)), ...(isOnce ? lowStockSeen(sent) : {}), ...ownBody(company.own, values.own) };
    const wrong = {
      ...purchaseOrderProblems(priced, { today: companyToday(), places }),
      // The remarks that are sent also hold the fields of the printed order, so what was typed is looked at.
      ...companyProblems(company, 'purchase-orders', { ...body, remarks: values.remarks }, { own: values.own, names: PO_NAMES }),
      ...(isSending ? sendProblems(values, supplier && chosen?.id === supplier.id ? (chosen.email ?? null) : undefined) : {}),
    };
    if (Object.keys(wrong).length > 0) return form.mark(wrong);
    if (isSending && !isSure) {
      const to = values.poType === 'ONE_TIME' ? values.oneTime.email.trim() : (chosen?.email ?? supplier?.supplierName);
      const isAgreed = await confirmAction({ title: 'Save and send this order?', message: `It is confirmed, and emailed with its PDF to ${to}.`, confirmLabel: 'Save and send', icon: 'send-outline' });
      if (!isAgreed) return;
    }
    isToSend.current = isSending;
    const ended = await form.submit(body);
    if (ended.end !== 'refused') return;
    if (ended.refusal.code === ORDERED_MEANWHILE) {
      const answer = await askOrderedMeanwhile(ended.refusal, 'Order it');
      if (!answer) return;
      const next = answer.choice === 'keep' ? sent.map((line, index) => (answer.places.has(index) ? unseenLine(line) : line)) : sent.filter((_line, index) => !answer.places.has(index));
      form.set({ lines: next });
      if (answer.choice === 'keep') await save(isSending, next, true);
    } else if (quote) {
      // Somebody else may have ordered from the same request: then the lines say what is left now.
      const left = await quote.reread().catch(() => null);
      const over = left ? poLineProblems(withMost(sent, left), places) : {};
      if (Object.keys(over).length > 0) form.mark(over);
    }
  }

  const reason = adding ?? (isOnline ? null : 'You’re offline. The order is kept on this phone until you’re connected.');
  return (
    <FormPage
      form={form}
      hidesKeyboard
      foot={
        <>
          <SaveFooter {...form.foot} label={canSend ? 'Save and send' : 'Save draft'} onSave={() => void save(canSend)} reason={reason} />
          {canSend && !form.save.unknown ? <Button label="Save draft" variant="secondary" size="sm" onPress={() => void save(false)} disabled={reason !== null || !isReady || locked} /> : null}
        </>
      }
    >
      {quote ? (
        <Section title={quote.title}>
          {quote.notes.map((note) => <Words key={note} tone="muted">{note}</Words>)}
        </Section>
      ) : null}
      <PurchaseOrderFields form={quote ? { ...form, values: { ...values, lines } } : form} shops={scope.shops} plants={plants} company={company} pricesIncludeTax={pricesIncludeTax} isFromQuote={quote !== undefined} />
    </FormPage>
  );
}
