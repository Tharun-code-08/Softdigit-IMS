import { Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { confirmAction } from '@/components/ConfirmSheet';
import { DetailField } from '@/components/DetailField';
import { EditGate } from '@/components/forms/EditGate';
import { RequestFields } from '@/components/forms/RequestFields';
import { EditFooter } from '@/components/kit/EditFooter';
import { FormPage } from '@/components/kit/FormPage';
import { Section } from '@/components/kit/Parts';
import { PermissionGate } from '@/components/PermissionGate';
import { useActions } from '@/hooks/use-actions';
import { useEditForm } from '@/hooks/use-edit-form';
import { mrKeys, putMaterialRequest, readMaterialRequest, useMaterialRequest, useRefreshMaterialRequests, type MaterialRequest } from '@/hooks/use-material-requests';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useShopScope } from '@/hooks/use-shop-scope';
import { isOffered } from '@/lib/kit/actions';
import { MATERIAL_REQUEST_ACTIONS, requestIsOver } from '@/lib/kit/actions/material-request';
import { bothChangedText, type Opened } from '@/lib/kit/edit-rules';
import { rereadRecord } from '@/lib/kit/reread';
import { REQUEST_LABELS, REQUEST_LINE_MARKS, REQUEST_SAME, REQUEST_STANDS, requestBody, requestEntry, requestProblems, type RequestForm } from '@/lib/material-request';
import { quantityPlaces } from '@/lib/po-form';
import { isGuestHouse } from '@/lib/pos/till';

const formOf = (id: string) => `material-request-edit:${id}`;
const openedRequest = (request: MaterialRequest): Opened<RequestForm> => ({ version: request.updatedAt ?? '', values: requestEntry(request) });

/** Changes a material request that is a draft, or was sent back. */
export default function ChangeMaterialRequestScreen() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const query = useMaterialRequest(id, { isAnew: true });
  const can = useActions(MATERIAL_REQUEST_ACTIONS, query.data);
  return (
    <PermissionGate permission={['shop:write', 'material_request:write']}>
      <EditGate query={query} about="this material request" form={formOf(id)} whyOver={requestIsOver} isOffered={isOffered(can, 'change')}>
        {(request) => <ChangeRequest request={request} />}
      </EditGate>
    </PermissionGate>
  );
}

function ChangeRequest({ request }: { request: MaterialRequest }) {
  const { id, requestNumber, shop, rejectionReason } = request;
  const queryClient = useQueryClient();
  const refreshRequests = useRefreshMaterialRequests();
  const { shops } = useShopScope();
  const places = quantityPlaces(isGuestHouse(useMobileConfig({ passive: true }).data));

  const form = useEditForm<RequestForm>({
    form: formOf(id),
    opened: openedRequest(request),
    read: async () => {
      const now = await rereadRecord(queryClient, mrKeys.detail(id), () => readMaterialRequest(id));
      if (!now) throw new Error('This request is no longer there.');
      return openedRequest(now);
    },
    // The request is replaced as a whole, and no version is compared: so it is read first.
    askFirst: (clashes) => confirmAction({ title: 'Changed by somebody else', message: `Somebody changed this request while you were typing.${bothChangedText(clashes, REQUEST_LABELS)}`, confirmLabel: 'Save mine', cancelLabel: 'Go back' }),
    send: ({ values }) => putMaterialRequest(id, requestBody(values)),
    what: 'request',
    saved: `${requestNumber} changed`,
    onSaved: () => {
      void queryClient.invalidateQueries({ queryKey: mrKeys.detail(id) });
      refreshRequests();
    },
    route: `/material-requests/${id}` as Href,
    labels: REQUEST_LABELS,
    names: { items: 'lines' },
    lines: { lines: REQUEST_LINE_MARKS },
    same: REQUEST_SAME,
    stands: REQUEST_STANDS,
  });

  return (
    <>
      <Stack.Screen options={{ title: `Change ${requestNumber}` }} />
      <FormPage form={form} hidesKeyboard foot={<EditFooter {...form.foot} label="Save changes" onSave={() => void form.submit(requestProblems(form.values, places))} />}>
        <RequestFields
          form={form}
          shop={shops.length > 1 || rejectionReason ? (
            <Section>
              {rejectionReason ? <DetailField label="Sent back" value={rejectionReason} /> : null}
              {shops.length > 1 ? <DetailField label="Shop" value={shop?.shopName} /> : null}
            </Section>
          ) : null}
        />
      </FormPage>
    </>
  );
}
