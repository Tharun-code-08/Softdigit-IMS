import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { SaveFooter } from '@/components/SaveFooter';
import { showToast } from '@/components/Toast';
import { Card, EmptyState, Input, Muted, Screen, Subtitle } from '@/components/ui';
import { useCreateDeliveryNote, type DeliveryNote } from '@/hooks/use-delivery-notes';
import { SerialLineButton } from '@/components/SerialLineButton';
import { useSaveOnce } from '@/hooks/use-save-once';
import { useSerialsOn } from '@/hooks/use-serials';
import { useSalesOrder } from '@/hooks/use-sales-orders';
import { deliveryItems, leftToShip, type OrderLineLeft } from '@/lib/delivery-lines';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { colors, typography } from '@/theme';

type Shown = { typed: Record<string, string>; serials: Record<string, string[]> };
type Body = { salesOrderId: string; items: NonNullable<ReturnType<typeof deliveryItems>['items']>; shown: Shown };

/**
 * Deliver from a confirmed order (mobile 3.2, R3): the quantity of each line to send (what is left, or less). Saved
 * once as a draft note to pick and then post (owner's choice).
 */
export default function DeliverScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ orderId?: string }>();
  const order = useSalesOrder(params.orderId ?? '');
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [serials, setSerials] = useState<Record<string, string[]>>({});
  const serialsOn = useSerialsOn();
  const create = useCreateDeliveryNote();
  const queryClient = useQueryClient();
  const save = useSaveOnce<Body, DeliveryNote>({
    form: params.orderId ? `delivery-note:${params.orderId}` : null,
    send: ({ salesOrderId, items }, key) => create.mutateAsync({ key, salesOrderId, items }),
    onSaved: (saved, screenOpen) => {
      // Found by asking: the lists have not heard of it yet.
      if (saved.via === 'check') void queryClient.invalidateQueries();
      showToast(saved.via === 'send' ? `Delivery ${saved.result.dnNumber} saved: pick and post it` : 'Delivery saved: pick and post it');
      if (screenOpen()) router.replace(`/delivery-notes/${saved.via === 'send' ? saved.result.id : saved.id}` as Href);
    },
  });

  // A save from an earlier visit that got no answer: the form shows what was sent.
  useEffect(() => {
    if (!save.unknown) return;
    setTyped(save.unknown.body.shown.typed);
    setSerials(save.unknown.body.shown.serials);
    // Once for each held save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.unknown?.firstSentAt]);

  if (!hasPermission(user, 'shop:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t make deliveries." />
      </Screen>
    );
  }
  if (order.isLoading) return <Screen><DetailSkeleton /></Screen>;
  if (order.isError || !order.data) return <Screen><ErrorState message="Could not load the order." onRetry={() => order.refetch()} /></Screen>;
  const so = order.data;
  const lines: OrderLineLeft[] = so.items.map((i) => ({
    id: i.id,
    label: i.product ? `${i.product.productCode} — ${i.product.description}` : 'Line',
    ordered: i.quantity,
    shipped: i.shippedQty ?? 0,
    serialised: serialsOn && Boolean(i.product?.isSerialised),
  }));
  const checked = deliveryItems(lines, typed, serials);
  const productOf = new Map(so.items.map((i) => [i.id, i.productId]));

  const onSave = () => {
    if (checked.items) void save.submit({ salesOrderId: so.id, items: checked.items, shown: { typed, serials } });
  };
  const startOver = () => {
    setTyped({});
    setSerials({});
  };

  return (
    <Screen
      footer={<SaveFooter save={save} what="delivery" label="Save delivery note" onSave={onSave} reason={checked.problem} wrong onStartOver={startOver} />}
    >
      <ScrollView keyboardShouldPersistTaps="handled">
        <Card>
          <Text style={styles.strong}>{so.soNumber}</Text>
          <Muted>{so.customer?.customerName ?? ''}</Muted>
        </Card>
        <Subtitle>What to deliver</Subtitle>
        {lines.map((line) => {
          const left = leftToShip(line);
          return (
            <Card key={line.id}>
              <Text style={styles.strong}>{line.label}</Text>
              <Muted>{`Ordered ${line.ordered} · delivered ${line.shipped} · left ${left}`}</Muted>
              {left > 0 ? (
                <>
                  <Input label="Deliver now" keyboardType="decimal-pad" value={typed[line.id] ?? String(left)} editable={!save.locked} onChangeText={(v) => setTyped((t) => ({ ...t, [line.id]: v }))} />
                  {line.serialised ? (
                    <SerialLineButton
                      label={line.label}
                      quantity={typed[line.id] ?? String(left)}
                      mode="out"
                      productId={productOf.get(line.id) ?? ''}
                      shopId={so.shopId}
                      value={serials[line.id] ?? []}
                      disabled={save.locked}
                      onChange={(list) => setSerials((s) => ({ ...s, [line.id]: list }))}
                    />
                  ) : null}
                </>
              ) : (
                <Muted>All delivered.</Muted>
              )}
            </Card>
          );
        })}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  strong: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
});
