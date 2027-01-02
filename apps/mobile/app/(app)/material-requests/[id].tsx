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
import { cancelMaterialRequest, moveMaterialRequest, mrKeys, orderMaterialRequest, readMaterialRequest, submitMaterialRequest, useApprovers, useMaterialRequest, useRefreshMaterialRequests, type MaterialRequest } from '@/hooks/use-material-requests';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useStep, type StepHandle, type StepResult } from '@/hooks/use-step';
import { describeError } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import { isOffered, type OfferedAction } from '@/lib/kit/actions';
import { MATERIAL_REQUEST_ACTIONS, movedFrom, newOrderOf, newTransferOf, orderedFrom, requestHint, sentTo, type MaterialRequestAction } from '@/lib/kit/actions/material-request';
import { documentStatus } from '@/lib/kit/document-status';
import { rereadRecord } from '@/lib/kit/reread';
import type { StepRules } from '@/lib/kit/step-rules';

type Rules = StepRules<MaterialRequest>;

/** A material request: change it, send it to an approver, cancel it, or, once it is approved, order it from a supplier or have it moved from another shop. It is approved in Approvals. */
export default function MaterialRequestScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const query = useMaterialRequest(id);
  const request = query.data;
  const refreshRequests = useRefreshMaterialRequests();
  const step = useStep<MaterialRequest>({ record: request, reread: () => rereadRecord(queryClient, mrKeys.detail(id), () => readMaterialRequest(id)), onChanged: refreshRequests });
  const can = useActions(MATERIAL_REQUEST_ACTIONS, request);
  const { sees } = useActionContext();
  const seesOrders = sees('purchase-orders');
  const seesTransfers = sees('stock-transfers');
  const approvers = useApprovers(isOffered(can, 'submit'));
  /** The window that asks for something first. `before`: the orders or the transfers there were when it opened, so that one made from it is known as its own. */
  const [open, setOpen] = useState<{ action: 'submit' | 'order' | 'move'; rules: Rules; before: string[] } | null>(null);
  /** The page of what was just made of it: it opens once the window has closed. */
  const made = useRef<string | null>(null);

  function onAction({ id: action, step: rules }: OfferedAction<MaterialRequest, MaterialRequestAction>, now: MaterialRequest) {
    if (action === 'change') return router.push(`/material-requests/edit?id=${now.id}` as Href);
    if (!rules) return;
    if (action === 'cancel') return void step.take(now, { id: action, rules, send: (headers) => cancelMaterialRequest(now.id, headers) });
    step.clear();
    made.current = null;
    if (action === 'submit' && approvers.isError) void approvers.refetch();
    setOpen({ action, rules, before: ((action === 'move' ? now.transfers : now.purchaseOrders) ?? []).map((one) => one.id) });
  }

  const send = (now: MaterialRequest, rules: Rules, approverId: string) =>
    step.take(now, { id: 'submit', rules: { ...rules, stands: sentTo(approverId), other: 'Somebody else has sent it for approval meanwhile.' }, send: (headers) => submitMaterialRequest(now.id, approverId, headers) });

  function order(now: MaterialRequest, rules: Rules, before: readonly string[], supplier: string): Promise<StepResult> {
    return step.take(now, {
      id: 'order',
      rules: { ...rules, stands: orderedFrom(supplier, before), other: 'Somebody else has ordered it meanwhile.' },
      send: (headers) => orderMaterialRequest(now.id, supplier, headers),
      onDone: (result, isHere) => {
        const id = result?.id ?? newOrderOf(queryClient.getQueryData<MaterialRequest>(mrKeys.detail(now.id)), before)?.id;
        if (isHere && id) made.current = `/purchase-orders/${id}`;
      },
    });
  }

  function move(now: MaterialRequest, rules: Rules, before: readonly string[], from: { id: string; shopName: string }): Promise<StepResult> {
    return step.take(now, {
      id: 'move',
      rules: { ...rules, stands: movedFrom(from.shopName, before), other: 'Somebody else has made the transfer meanwhile.' },
      send: (headers) => moveMaterialRequest(now.id, from.id, headers),
      onDone: (result, isHere) => {
        const id = result?.id ?? newTransferOf(queryClient.getQueryData<MaterialRequest>(mrKeys.detail(now.id)), before)?.id;
        if (isHere && id) made.current = `/stock-transfers/${id}`;
      },
    });
  }

  function close() {
    setOpen(null);
    if (made.current) router.push(made.current as Href);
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
        {({ purpose, requestDate, requiredBy, notes, rejectionReason, items = [], purchaseOrders = [], transfers = [] }) => (
          <>
            <Section>
              <DetailField label="For" value={purpose === 'TRANSFER' ? 'Moving in from another shop' : 'Buying'} />
              <DetailField label="Asked on" value={formatDate(requestDate)} />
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

            {transfers.length > 0 ? <SectionHeader title="Stock transfers" count={transfers.length} icon="swap-horizontal-outline" /> : null}
            {transfers.map((one) => (seesTransfers ? (
              <OpenCard key={one.id} title={one.transferNumber} about={one.fromShop ? `From ${one.fromShop.shopName}` : undefined} statuses={[documentStatus('stock-transfer', one.status)]} hint="Opens the stock transfer" onPress={() => router.push(`/stock-transfers/${one.id}` as Href)} />
            ) : (
              <Section key={one.id}><DetailField label={one.transferNumber} value={documentStatus('stock-transfer', one.status).label} /></Section>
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
      {request && open?.action === 'move' ? <MoveFrom request={request} step={step} onMove={(from) => move(request, open.rules, open.before, from)} onClose={close} /> : null}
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

/** The transfer goes between two shops, and the server wants both to be open to the person. */
function MoveFrom({ request, step, onMove, onClose }: { request: MaterialRequest; step: StepHandle; onMove: (from: { id: string; shopName: string }) => Promise<StepResult>; onClose: () => void }) {
  const shops = useShopScope().shops.filter(({ id }) => id !== request.shopId);
  const [fromId, setFromId] = useState('');
  const from = shops.find(({ id }) => id === fromId);
  return (
    <StepSheet
      title={`Create a transfer for ${request.requestNumber}`}
      text="A draft stock transfer is made for what is still to move. The goods move once it is posted."
      confirmLabel="Create transfer"
      disabled={!from}
      step={step}
      onConfirm={() => (from ? onMove(from) : Promise.resolve({ end: 'ignored' as const }))}
      onClose={onClose}
    >
      {shops.length === 0 ? (
        <SheetText>You need the right to the shop the goods come from.</SheetText>
      ) : (
        <SelectField label="Move from" placeholder="Choose the shop" value={fromId} options={shops.map(({ id, shopName }) => ({ value: id, label: shopName }))} onChange={setFromId} disabled={step.busy !== null} />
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
