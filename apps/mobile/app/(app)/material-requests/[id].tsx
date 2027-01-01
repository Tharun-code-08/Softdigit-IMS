import { useState } from 'react';
import { Alert, RefreshControl, ScrollView } from 'react-native';
import { Link, router, useLocalSearchParams, type Href } from 'expo-router';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { PermissionGate } from '@/components/PermissionGate';
import { SelectSheet } from '@/components/SelectSheet';
import { StatusBadge } from '@/components/StatusBadge';
import { SupplierPicker } from '@/components/SupplierPicker';
import { showToast } from '@/components/Toast';
import { Button, Card, ListRow, Muted, Screen, Subtitle, Title } from '@/components/ui';
import { useApprovers, useMaterialRequest, useMaterialRequestAction } from '@/hooks/use-material-requests';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDate } from '@/lib/format';
import { canCancelRequest, leftToOrder } from '@/lib/material-request';
import { isOnline } from '@/lib/network';
import { hasAnyPermission, hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

/**
 * A material request (mobile 3.3, T2): send it to an approver, cancel it, or (approved, to buy) turn it into a draft
 * purchase order for a supplier. Approving happens in Approvals.
 */
export default function MaterialRequestScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = (Array.isArray(params.id) ? params.id[0] : params.id) ?? '';
  const user = useAuthStore((s) => s.user);
  const query = useMaterialRequest(id);
  const request = query.data;
  const canWrite = hasAnyPermission(user, 'shop:write', 'material_request:write');
  const editable = request?.status === 'DRAFT' || request?.status === 'REJECTED';
  const approvers = useApprovers(canWrite && editable);
  const act = useMaterialRequestAction();
  const [choosing, setChoosing] = useState(false);
  const [ordering, setOrdering] = useState(false);
  const options = (approvers.data ?? []).filter((a) => a.id !== request?.requestedById).map((a) => ({ value: a.id, label: a.name }));
  const canOrder = request?.status === 'APPROVED' && request.purpose === 'PURCHASE' && leftToOrder(request.items) && hasPermission(user, 'purchase_order:create');

  async function run(action: Parameters<typeof act.mutateAsync>[0], done: string) {
    if (!isOnline()) return void Alert.alert('You’re offline', 'This works only while connected.');
    try {
      const result = await act.mutateAsync(action);
      showToast(done);
      if (action.kind === 'purchase-order' && result && 'poNumber' in result) router.push(`/purchase-orders/${result.id}` as Href);
    } catch (err) {
      Alert.alert('Not done', getApiErrorMessage(err));
    }
  }

  return (
    <PermissionGate permission={['shop:read', 'material_request:read']}>
      <Screen>
        {query.isLoading ? (
          <DetailSkeleton />
        ) : query.isError || !request ? (
          <ErrorState message="Could not load this request." onRetry={() => query.refetch()} />
        ) : (
          <ScrollView keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}>
            <Title>{request.requestNumber}</Title>
            <StatusBadge status={request.status} />
            <Card>
              <DetailField label="For" value={request.purpose === 'TRANSFER' ? 'Moving in from another shop' : 'Buying'} />
              <DetailField label="Shop" value={request.shop?.shopName ?? '—'} />
              <DetailField label="Raised" value={formatDate(request.requestDate)} />
              {request.requiredBy ? <DetailField label="Needed by" value={formatDate(request.requiredBy)} /> : null}
              {request.notes ? <DetailField label="Notes" value={request.notes} /> : null}
              {request.status === 'REJECTED' && request.rejectionReason ? <Muted>{`Sent back: ${request.rejectionReason}`}</Muted> : null}
            </Card>
            <Subtitle>Products</Subtitle>
            {(request.items ?? []).map((item) => (
              <ListRow key={item.id} title={`${item.product.productCode} — ${item.product.description}`} subtitle={`${Number(item.quantity)} ${item.product.uom}${Number(item.orderedQuantity ?? 0) > 0 ? ` · ${Number(item.orderedQuantity)} ordered` : ''}`} />
            ))}

            {canWrite && editable ? (
              approvers.isError ? (
                <Muted>{getApiErrorMessage(approvers.error, 'Could not load who can approve it.')}</Muted>
              ) : (
                <Button label="Send for approval" icon="paper-plane-outline" loading={act.isPending} disabled={!options.length} onPress={() => setChoosing(true)} />
              )
            ) : null}
            {request.status === 'PENDING_APPROVAL' ? <Muted>Waiting for the approver to decide it in Approvals. To cancel it, ask the approver to reject it first.</Muted> : null}
            {canOrder ? (
              ordering ? (
                <>
                  <Subtitle>Order from</Subtitle>
                  <SupplierPicker excludeOneTime onPick={(s) => void run({ kind: 'purchase-order', id: request.id, supplier: s.supplierName }, 'Draft purchase order made')} />
                </>
              ) : (
                <Button label="Turn into a purchase order" icon="document-text-outline" onPress={() => setOrdering(true)} />
              )
            ) : null}
            {canWrite && canCancelRequest(request.status) ? (
              <Button
                label="Cancel request"
                variant="danger"
                onPress={() =>
                  Alert.alert('Cancel this request?', 'It can’t be sent or ordered afterwards.', [
                    { text: 'Back', style: 'cancel' },
                    { text: 'Cancel request', style: 'destructive', onPress: () => void run({ kind: 'cancel', id: request.id }, 'Request cancelled') },
                  ])
                }
              />
            ) : null}

            {(request.purchaseOrders ?? []).map((po) => (
              <Link key={po.id} href={`/purchase-orders/${po.id}` as Href} asChild>
                <ListRow title={po.poNumber} subtitle={`Purchase order · ${po.supplier} · ${po.status.toLowerCase()}`} />
              </Link>
            ))}
          </ScrollView>
        )}
        <SelectSheet
          visible={choosing}
          title="Who approves it?"
          options={options}
          value=""
          onSelect={(approverId) => {
            setChoosing(false);
            if (request) void run({ kind: 'submit', id: request.id, approverId }, 'Sent for approval');
          }}
          onClose={() => setChoosing(false)}
        />
      </Screen>
    </PermissionGate>
  );
}
