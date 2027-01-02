import type { Href } from 'expo-router';
import { RequestFields } from '@/components/forms/RequestFields';
import { MarkedGroup } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { SaveFooter } from '@/components/SaveFooter';
import { ShopChips } from '@/components/ShopChips';
import { EmptyState, Screen, Subtitle } from '@/components/ui';
import { useCreateForm } from '@/hooks/use-create-form';
import { postMaterialRequest, useRefreshMaterialRequests, type MaterialRequest } from '@/hooks/use-material-requests';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { askOrderedMeanwhile, useOrderSeed } from '@/hooks/use-order-seed';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { emptyRequest, isEmptyRequest, REQUEST_LINE_MARKS, requestBody, requestLine, requestProblems, unseenRequestLine, type RequestForm, type RequestLine } from '@/lib/material-request';
import { useIsOnline } from '@/lib/network';
import { lowStockSeen, ORDERED_MEANWHILE } from '@/lib/order-seed';
import { hasAnyPermission } from '@/lib/permissions';
import { quantityPlaces } from '@/lib/po-form';
import { isGuestHouse } from '@/lib/pos/till';
import { useAuthStore } from '@/store/authStore';

type Body = Parameters<typeof postMaterialRequest>[0];

/** New material request: what the shop needs, to buy or to move in, saved once as a draft. Opened from what is low, it has those products. */
export default function NewMaterialRequestScreen() {
  const user = useAuthStore((s) => s.user);
  const isOnline = useIsOnline();
  const scope = useShopScope();
  const isOnce = useServerCan('order-once');
  const places = quantityPlaces(isGuestHouse(useMobileConfig({ passive: true }).data));
  const refreshRequests = useRefreshMaterialRequests();

  const form = useCreateForm<RequestForm, Body, MaterialRequest>({
    form: 'material-request-new',
    start: () => emptyRequest(scope.shopId),
    isEmpty: isEmptyRequest,
    send: postMaterialRequest,
    route: (id) => `/material-requests/${id}` as Href,
    what: 'request',
    saved: (request) => `${request ? `Request ${request.requestNumber}` : 'Request'} saved: send it for approval`,
    onSaved: refreshRequests,
    names: { items: 'lines' },
    lines: { lines: REQUEST_LINE_MARKS },
  });
  const { values } = form;
  useShopOfForm(scope, { current: values.shopId, isFresh: form.isFresh, locked: form.locked }, (id) => form.fillOver({ shopId: id }));
  const adding = useOrderSeed<RequestLine, RequestForm>({
    kind: 'request',
    form,
    what: 'material request',
    line: (product, { quantity, onTheWay, seen }) => ({ ...requestLine(product, quantity), onTheWay, seen }),
    begin: () => ({}),
  });

  if (!hasAnyPermission(user, 'shop:write', 'material_request:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t raise material requests." />
      </Screen>
    );
  }

  async function save(lines: RequestLine[] = values.lines): Promise<void> {
    const sent = { ...values, lines };
    const ended = await form.submit({ ...requestBody(sent), ...(isOnce ? lowStockSeen(lines) : {}) }, requestProblems(sent, places));
    if (ended.end !== 'refused' || ended.refusal.code !== ORDERED_MEANWHILE) return;
    const answer = await askOrderedMeanwhile(ended.refusal, 'Ask for it');
    if (!answer) return;
    const next = answer.choice === 'keep' ? lines.map((line, index) => (answer.places.has(index) ? unseenRequestLine(line) : line)) : lines.filter((_line, index) => !answer.places.has(index));
    form.set({ lines: next });
    if (answer.choice === 'keep') await save(next);
  }

  const shop = form.field('shopId');
  return (
    <FormPage form={form} hidesKeyboard foot={<SaveFooter {...form.foot} label="Save request" onSave={() => void save()} reason={adding ?? (isOnline ? null : 'You’re offline. The request is kept on this phone until you’re connected.')} />}>
      <RequestFields
        form={form}
        shop={scope.shops.length > 1 || shop.error ? (
          <MarkedGroup error={shop.error}>
            <Subtitle>Shop</Subtitle>
            <ShopChips shops={scope.shops} value={values.shopId} onChange={(shopId) => form.set((now) => ({ shopId, lines: now.lines.map(unseenRequestLine) }))} disabled={form.locked} />
          </MarkedGroup>
        ) : null}
      />
    </FormPage>
  );
}
