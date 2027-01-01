import type { Href } from 'expo-router';
import { FormSection } from '@/components/FormSection';
import { DayField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { RequestLinesEditor } from '@/components/RequestLinesEditor';
import { SaveFooter } from '@/components/SaveFooter';
import { SelectField } from '@/components/SelectField';
import { ShopChips } from '@/components/ShopChips';
import { EmptyState, Screen, Subtitle } from '@/components/ui';
import { useCreateForm } from '@/hooks/use-create-form';
import { postMaterialRequest, useRefreshMaterialRequests, type MaterialRequest } from '@/hooks/use-material-requests';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { emptyRequest, isEmptyRequest, PURPOSES, REQUEST_LINE_MARKS, requestBody, requestProblems, type RequestBody, type RequestForm } from '@/lib/material-request';
import { useIsOnline } from '@/lib/network';
import { hasAnyPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

const TO = PURPOSES.map(({ value, label }) => ({ value, label }));

/** New material request: what the shop needs, to buy or to move in, saved once as a draft. */
export default function NewMaterialRequestScreen() {
  const user = useAuthStore((s) => s.user);
  const isOnline = useIsOnline();
  const scope = useShopScope();
  const refreshRequests = useRefreshMaterialRequests();

  const form = useCreateForm<RequestForm, RequestBody, MaterialRequest>({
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
  const { shopId, lines } = form.values;
  useShopOfForm(scope, { current: shopId, isFresh: form.isFresh, locked: form.locked }, (id) => form.fillOver({ shopId: id }));

  if (!hasAnyPermission(user, 'shop:write', 'material_request:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t raise material requests." />
      </Screen>
    );
  }

  const shop = form.field('shopId');
  const purpose = form.field('purpose');
  return (
    <FormPage
      form={form}
      hidesKeyboard
      foot={
        <SaveFooter
          {...form.foot}
          label="Save request"
          onSave={() => void form.submit(requestBody(form.values), requestProblems(form.values))}
          reason={isOnline ? null : 'You’re offline. The request is kept on this phone until you’re connected.'}
        />
      }
    >
      {scope.shops.length > 1 || shop.error ? (
        <MarkedGroup error={shop.error}>
          <Subtitle>Shop</Subtitle>
          <ShopChips shops={scope.shops} value={shopId} onChange={shop.onChange} disabled={form.locked} />
        </MarkedGroup>
      ) : null}
      <SelectField label="To" options={TO} {...purpose} onChange={(value) => purpose.onChange(value as RequestForm['purpose'])} />
      <DayField label="Needed by" isOptional {...form.field('requiredBy')} />

      <FormSection title={`Products (${lines.length})`}>
        <MarkedGroup error={form.field('lines').error}>
          <RequestLinesEditor lines={lines} onChange={form.field('lines').onChange} shopId={shopId} editable={!form.locked} errors={form.lineErrors('lines')} />
        </MarkedGroup>
      </FormSection>

      <FormSection title="Notes">
        <TextField {...form.field('notes')} multiline maxLength={1000} accessibilityLabel="Notes" />
      </FormSection>
    </FormPage>
  );
}
