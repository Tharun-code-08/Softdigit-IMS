import { useRef, useState } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DetailField } from '@/components/DetailField';
import { OpenCard } from '@/components/kit/OpenCard';
import { Item, Section, Words } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { SheetText } from '@/components/kit/Sheet';
import { StepSheet } from '@/components/kit/StepSheet';
import { PermissionGate } from '@/components/PermissionGate';
import { SectionHeader } from '@/components/SectionHeader';
import { SelectField } from '@/components/SelectField';
import { SupplierPicker } from '@/components/SupplierPicker';
import { Button } from '@/components/ui';
import { useActionContext, useActions } from '@/hooks/use-actions';
import { cancelMaterialRequest, mrKeys, orderMaterialRequest, readMaterialRequest, submitMaterialRequest, useApprovers, useMaterialRequest, useRefreshMaterialRequests, type MaterialRequest } from '@/hooks/use-material-requests';
import { useStep, type StepHandle, type StepResult } from '@/hooks/use-step';
import { describeError } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import { isOffered, type OfferedAction } from '@/lib/kit/actions';
import { MATERIAL_REQUEST_ACTIONS, newOrderOf, orderedFrom, requestHint, sentTo, type MaterialRequestAction } from '@/lib/kit/actions/material-request';
import { documentStatus } from '@/lib/kit/document-status';
import { rereadRecord } from '@/lib/kit/reread';
import type { StepRules } from '@/lib/kit/step-rules';

type Rules = StepRules<MaterialRequest>;

/** A material request: send it to an approver, cancel it, or, once it is approved, order it from a supplier. It is approved in Approvals. */
export default function MaterialRequestScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const query = useMaterialRequest(id);
  const request = query.data;
  const refreshRequests = useRefreshMaterialRequests();
  const step = useStep<MaterialRequest>({ record: request, reread: () => rereadRecord(queryClient, mrKeys.detail(id), () => readMaterialRequest(id)), onChanged: refreshRequests });
  const can = useActions(MATERIAL_REQUEST_ACTIONS, request);
  const seesOrders = useActionContext().sees('purchase-orders');
  const approvers = useApprovers(isOffered(can, 'submit'));
  /** The window that asks for something first. `before`: the orders there were when it opened, so that one made from it is known as its own. */
  const [open, setOpen] = useState<{ action: 'submit' | 'order'; rules: Rules; before: string[] } | null>(null);
  /** The order that was just made: its page opens once the window has closed. */
  const made = useRef<string | null>(null);

  function onAction({ id: action, step: rules }: OfferedAction<MaterialRequest, MaterialRequestAction>, now: MaterialRequest) {
    if (!rules) return;
    if (action === 'cancel') return void step.take(now, { id: action, rules, send: (headers) => cancelMaterialRequest(now.id, headers) });
    step.clear();
    made.current = null;
    if (action === 'submit' && approvers.isError) void approvers.refetch();
    setOpen({ action, rules, before: (now.purchaseOrders ?? []).map((one) => one.id) });
  }

  const send = (now: MaterialRequest, rules: Rules, approverId: string) =>
    step.take(now, { id: 'submit', rules: { ...rules, stands: sentTo(approverId), other: 'Somebody else has sent it for approval meanwhile.' }, send: (headers) => submitMaterialRequest(now.id, approverId, headers) });

  function order(now: MaterialRequest, rules: Rules, before: readonly string[], supplier: string): Promise<StepResult> {
    return step.take(now, {
      id: 'order',
      rules: { ...rules, stands: orderedFrom(supplier, before), other: 'Somebody else has ordered it meanwhile.' },
      send: (headers) => orderMaterialRequest(now.id, supplier, headers),
      onDone: (result, isHere) => {
        if (isHere) made.current = result?.id ?? newOrderOf(queryClient.getQueryData<MaterialRequest>(mrKeys.detail(now.id)), before)?.id ?? null;
      },
    });
  }

  function close() {
    setOpen(null);
    if (made.current) router.push(`/purchase-orders/${made.current}` as Href);
    made.current = null;
  }

  return (
    <PermissionGate permission={['shop:read', 'material_request:read']}>
      <RecordPage
        query={query}
        about="this material request"
        record={{ kind: 'material-request', id }}
        head={({ requestNumber, status, shop }) => ({ title: requestNumber, statuses: [documentStatus('material-request', status)], who: shop?.shopName })}
        actions={can}
        onAction={onAction}
        step={step}
        instead={request ? requestHint(request) : null}
      >
        {({ purpose, requestDate, requiredBy, notes, rejectionReason, items = [], purchaseOrders = [] }) => (
          <>
            <Section>
              <DetailField label="For" value={purpose === 'TRANSFER' ? 'Moving in from another shop' : 'Buying'} />
              <DetailField label="Raised" value={formatDate(requestDate)} />
              {requiredBy ? <DetailField label="Needed by" value={formatDate(requiredBy)} /> : null}
              {notes ? <DetailField label="Notes" value={notes} /> : null}
              {/* The server takes it out once the request is sent again. */}
              {rejectionReason ? <DetailField label="Sent back" value={rejectionReason} /> : null}
            </Section>

            <Section title={`Products (${items.length})`}>
              {items.map(({ id: itemId, product, quantity, orderedQuantity, notes: note }, index) => (
                <Item key={itemId} first={index === 0}>
                  <Words tone="strong">{`${product.productCode} — ${product.description}`}</Words>
                  <Words tone="muted">{[`${Number(quantity)} ${product.uom}`, Number(orderedQuantity ?? 0) > 0 ? `${Number(orderedQuantity)} ordered` : null, note].filter(Boolean).join(' · ')}</Words>
                </Item>
              ))}
            </Section>

            {purchaseOrders.length > 0 ? <SectionHeader title="Purchase orders" count={purchaseOrders.length} icon="document-text-outline" /> : null}
            {purchaseOrders.map((one) => (seesOrders ? (
              <OpenCard key={one.id} title={one.poNumber} about={one.supplier} statuses={[documentStatus('purchase-order', one.status)]} hint="Opens the purchase order" onPress={() => router.push(`/purchase-orders/${one.id}` as Href)} />
            ) : (
              <Section key={one.id}><DetailField label={one.poNumber} value={documentStatus('purchase-order', one.status).label} /></Section>
            )))}
          </>
        )}
      </RecordPage>
      {request && open?.action === 'submit' ? (
        <SendForApproval
          request={request}
          // Somebody else than who raised it.
          people={approvers.data?.filter((person) => person.id !== request.requestedById)}
          problem={approvers.isError ? `Could not load who can approve it. ${describeError(approvers.error).message}` : undefined}
          step={step}
          onSend={(approverId) => send(request, open.rules, approverId)}
          onClose={close}
        />
      ) : null}
      {request && open?.action === 'order' ? <OrderFrom request={request} step={step} onOrder={(supplier) => order(request, open.rules, open.before, supplier)} onClose={close} /> : null}
    </PermissionGate>
  );
}

function SendForApproval({ request, people, problem, step, onSend, onClose }: {
  request: MaterialRequest;
  /** Who can approve it. Left out while that is not known yet. */
  people?: { id: string; name: string }[];
  problem?: string;
  step: StepHandle;
  onSend: (approverId: string) => Promise<StepResult>;
  onClose: () => void;
}) {
  const [approverId, setApproverId] = useState('');
  return (
    <StepSheet
      title={`Send ${request.requestNumber} for approval?`}
      text="It can’t be changed while it waits. Once it is approved, the goods can be ordered or moved."
      problem={problem}
      confirmLabel="Send for approval"
      disabled={approverId === ''}
      step={step}
      onConfirm={() => onSend(approverId)}
      onClose={onClose}
    >
      {people?.length === 0 ? (
        <SheetText>There is nobody else in this company who could approve it yet.</SheetText>
      ) : (
        <SelectField
          label="Who approves it?"
          placeholder={people || problem ? 'Choose a person' : 'Loading…'}
          value={approverId}
          options={(people ?? []).map(({ id, name }) => ({ value: id, label: name }))}
          onChange={setApproverId}
          disabled={!people || step.busy !== null}
        />
      )}
    </StepSheet>
  );
}

function OrderFrom({ request, step, onOrder, onClose }: { request: MaterialRequest; step: StepHandle; onOrder: (supplier: string) => Promise<StepResult>; onClose: () => void }) {
  const [supplier, setSupplier] = useState('');
  return (
    <StepSheet
      title={`Order ${request.requestNumber}`}
      text="A draft purchase order is made for what is still to order, at the buying prices of the products."
      confirmLabel="Make purchase order"
      disabled={supplier === ''}
      step={step}
      onConfirm={() => onOrder(supplier)}
      onClose={onClose}
    >
      {supplier ? (
        <>
          <DetailField label="Order from" value={supplier} />
          <Button label="Change supplier" variant="secondary" size="sm" onPress={() => setSupplier('')} disabled={step.busy !== null} />
        </>
      ) : (
        <>
          <SheetText>Who do you order from?</SheetText>
          <SupplierPicker excludeOneTime adds={{ shopId: request.shopId }} onPick={(picked) => setSupplier(picked.supplierName)} />
        </>
      )}
    </StepSheet>
  );
}
