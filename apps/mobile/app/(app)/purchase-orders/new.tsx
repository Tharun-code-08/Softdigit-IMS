import { useEffect, useRef } from 'react';
import { useLocalSearchParams, type Href } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { PurchaseOrderFields } from '@/components/forms/PurchaseOrderFields';
import { WebsiteOnly } from '@/components/forms/WebsiteOnly';
import { FormPage } from '@/components/kit/FormPage';
import { SaveFooter } from '@/components/SaveFooter';
import { showToast } from '@/components/Toast';
import { Button, EmptyState, Screen } from '@/components/ui';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useCreateForm } from '@/hooks/use-create-form';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { postPurchaseOrder, useRefreshPurchaseOrders, type PurchaseOrder } from '@/hooks/use-purchase-orders';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { useShops } from '@/hooks/use-shops';
import { useSupplier } from '@/hooks/use-suppliers';
import { usePricesIncludeTax } from '@/hooks/use-tax-pricing';
import { companyProblems, ownBody, websiteOnly } from '@/lib/company-fields';
import { companyToday } from '@/lib/kit/clock';
import { useIsOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { emptyPurchaseOrder, isEmptyPurchaseOrder, PO_LINE_MARKS, PO_NAMES, purchaseOrderBody, purchaseOrderProblems, quantityPlaces, restorePoDraft, sendProblems, type PoEntry } from '@/lib/po-form';
import { isGuestHouse } from '@/lib/pos/till';
import { sendOnOpening } from '@/lib/purchase-order-actions';
import { useAuthStore } from '@/store/authStore';

type Body = Parameters<typeof postPurchaseOrder>[0];

/**
 * New purchase order, with the fields of the web. It is saved once as a draft. The fields that the printed order needs are stored
 * the way the web stores them, so an order made here reads the same there. (PO Priority is on the web form and never saved there, so
 * it is not here.) "Save & Send" also confirms it and emails it to the supplier: its page does that, so that what became of each step
 * stands there.
 */
export default function NewPurchaseOrderScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ supplierId?: string }>();
  const isOnline = useIsOnline();
  const scope = useShopScope();
  // Its address is where the goods go, and its contact stands on the printed order.
  const plants = useShops().data ?? [];
  const pricesIncludeTax = usePricesIncludeTax();
  const company = useCompanyFields('purchase-orders');
  const places = quantityPlaces(isGuestHouse(useMobileConfig({ passive: true }).data));
  const refreshOrders = useRefreshPurchaseOrders();
  const addressOf = (shopId: string) => plants.find(({ id }) => id === shopId)?.address?.trim() ?? '';
  /** "Save & Send" was tapped, and not "Save as Draft". */
  const isToSend = useRef(false);

  const form = useCreateForm<PoEntry, Body, PurchaseOrder>({
    form: 'purchase-order-new',
    start: () => emptyPurchaseOrder({ shopId: scope.shopId, today: companyToday(), requisitioner: user?.name ?? '', address: addressOf(scope.shopId) }),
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
  // With the shop goes its address, as long as nothing is typed.
  useShopOfForm(scope, { current: shopId, isFresh, locked: form.locked }, (id) => form.fillOver({ shopId: id, ...(isFresh ? { deliveryAddress: addressOf(id) } : {}) }));

  // The address of the plant, once it is known, and as long as nobody has written another one.
  const plantAddress = addressOf(shopId);
  const { isReady, locked } = form;
  useEffect(() => {
    if (isReady && !locked && plantAddress && !deliveryAddress.trim()) fill({ deliveryAddress: plantAddress });
    // Once for each plant: an address that somebody takes out stays out.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady, shopId, plantAddress]);

  // Opened from a supplier's page: that supplier, unless something is in the form already.
  const { data: linked } = useSupplier(params.supplierId ?? '');
  useEffect(() => {
    if (isFresh && linked) fill({ supplier: { id: linked.id, supplierName: linked.supplierName } });
  }, [isFresh, linked, fill]);
  const { data: chosen } = useSupplier(supplier?.id ?? '');

  if (!hasPermission(user, 'purchase_order:create')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t make purchase orders." />
      </Screen>
    );
  }
  const elsewhere = websiteOnly(company, 'purchase-orders');
  // An unfinished save keeps its way out.
  if (elsewhere && !form.save.unknown) return <WebsiteOnly message={elsewhere} path="/purchase-orders/new" />;

  // Sending confirms the order, which needs the right to approve it, as on the web.
  const canSend = hasPermission(user, 'purchase_order:approve');

  async function save(isSending: boolean) {
    const priced = { ...values, pricesIncludeTax };
    const body: Body = { ...purchaseOrderBody(priced, plants.find(({ id }) => id === shopId)), ...ownBody(company.own, values.own) };
    const wrong = {
      ...purchaseOrderProblems(priced, { today: companyToday(), places }),
      // The remarks that are sent also hold the fields of the printed order, so what was typed is looked at.
      ...companyProblems(company, 'purchase-orders', { ...body, remarks: values.remarks }, { own: values.own, names: PO_NAMES }),
      ...(isSending ? sendProblems(values, supplier && chosen?.id === supplier.id ? (chosen.email ?? null) : undefined) : {}),
    };
    if (Object.keys(wrong).length > 0) return form.mark(wrong);
    if (isSending) {
      const to = values.poType === 'ONE_TIME' ? values.oneTime.email.trim() : (chosen?.email ?? supplier?.supplierName);
      const isSure = await confirmAction({ title: 'Save and send this order?', message: `It is confirmed, and emailed with its PDF to ${to}.`, confirmLabel: 'Save & Send', icon: 'send-outline' });
      if (!isSure) return;
    }
    isToSend.current = isSending;
    await form.submit(body);
  }

  const reason = isOnline ? null : 'You’re offline. The order is kept on this phone until you’re connected.';
  return (
    <FormPage
      form={form}
      hidesKeyboard
      foot={
        <>
          <SaveFooter {...form.foot} label={canSend ? 'Save & Send' : 'Save as Draft'} onSave={() => void save(canSend)} reason={reason} />
          {canSend && !form.save.unknown ? <Button label="Save as Draft" variant="secondary" size="sm" onPress={() => void save(false)} disabled={reason !== null || !isReady || locked} /> : null}
        </>
      }
    >
      <PurchaseOrderFields form={form} shops={scope.shops} plants={plants} company={company} pricesIncludeTax={pricesIncludeTax} />
    </FormPage>
  );
}
