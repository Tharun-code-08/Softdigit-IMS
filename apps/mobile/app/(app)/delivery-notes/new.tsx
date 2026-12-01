import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Input, KeyboardAvoider, Muted, Screen, Subtitle } from '@/components/ui';
import { useCreateDeliveryNote } from '@/hooks/use-delivery-notes';
import { SerialLineButton } from '@/components/SerialLineButton';
import { useSerialsOn } from '@/hooks/use-serials';
import { useSalesOrder } from '@/hooks/use-sales-orders';
import { deliveryItems, leftToShip, type OrderLineLeft } from '@/lib/delivery-lines';
import { newDocumentKey, saveOutcome } from '@/lib/documents/save-outcome';
import { getApiErrorMessage } from '@/lib/api-error';
import { isOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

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
  const [key] = useState(() => newDocumentKey('dn'));
  const [unconfirmed, setUnconfirmed] = useState(false);
  const create = useCreateDeliveryNote();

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

  async function save() {
    if (!checked.items) return;
    if (!isOnline()) return void Alert.alert('You’re offline', 'Deliveries are saved only while connected.');
    try {
      const note = await create.mutateAsync({ key, salesOrderId: so.id, items: checked.items });
      showToast(`Delivery ${note.dnNumber} saved: pick and post it`);
      router.replace(`/delivery-notes/${note.id}` as Href);
    } catch (error) {
      if (saveOutcome(error) === 'refused') Alert.alert('Not saved', getApiErrorMessage(error));
      else {
        setUnconfirmed(true);
        Alert.alert('Not confirmed', 'We couldn’t confirm the delivery was saved. Tap Save again to check: it won’t be saved twice.');
      }
    }
  }

  return (
    <Screen>
      <KeyboardAvoider>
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
                    <Input label="Deliver now" keyboardType="decimal-pad" value={typed[line.id] ?? String(left)} editable={!unconfirmed} onChangeText={(v) => setTyped((t) => ({ ...t, [line.id]: v }))} />
                    {line.serialised ? (
                      <SerialLineButton
                        label={line.label}
                        quantity={typed[line.id] ?? String(left)}
                        mode="out"
                        productId={productOf.get(line.id) ?? ''}
                        shopId={so.shopId}
                        value={serials[line.id] ?? []}
                        disabled={unconfirmed}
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
          <View style={styles.save}>
            {checked.problem ? <Muted style={styles.problem}>{checked.problem}</Muted> : null}
            <Button label={unconfirmed ? 'Save again' : 'Save delivery note'} onPress={save} loading={create.isPending} disabled={!!checked.problem || create.isPending} />
          </View>
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  strong: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  problem: { color: colors.danger },
  save: { marginTop: spacing.lg, marginBottom: spacing.xl, gap: spacing.sm },
});
