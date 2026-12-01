import { useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { SerialLineButton } from '@/components/SerialLineButton';
import { ChoiceChips } from '@/components/ShopChips';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Input, KeyboardAvoider, Muted, Screen } from '@/components/ui';
import { useGoodsReceipt } from '@/hooks/use-goods-receipts';
import { useSerialsOn } from '@/hooks/use-serials';
import { useCreateSupplierReturn } from '@/hooks/use-supplier-returns';
import { getApiErrorMessage } from '@/lib/api-error';
import { newDocumentKey, saveOutcome } from '@/lib/documents/save-outcome';
import { isOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { REASONS, returnItems, type ReturnLine } from '@/lib/supplier-return';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

/** Return goods from a posted receipt (mobile 3.4, V3): how many of each line go back, why, and their serials. */
export default function NewSupplierReturnScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ grId?: string }>();
  const grQuery = useGoodsReceipt(params.grId ?? '');
  const gr = grQuery.data;
  const serialsOn = useSerialsOn();
  const [lines, setLines] = useState<ReturnLine[]>([]);
  const [remarks, setRemarks] = useState('');
  const [key] = useState(() => newDocumentKey('srt'));
  const [unconfirmed, setUnconfirmed] = useState(false);
  const create = useCreateSupplierReturn();

  useEffect(() => {
    if (!gr || lines.length) return;
    setLines(
      gr.items.map((i) => ({
        grItemId: i.id,
        label: `${i.product.productCode} — ${i.product.description}`,
        received: i.quantity,
        quantity: '',
        reason: 'DAMAGED',
        serialised: serialsOn && Boolean((i.product as { isSerialised?: boolean }).isSerialised),
        serials: [],
      })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gr?.id, serialsOn]);

  if (!hasPermission(user, 'shop:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t return goods to suppliers." />
      </Screen>
    );
  }
  if (grQuery.isLoading) return <Screen><DetailSkeleton /></Screen>;
  if (grQuery.isError || !gr) return <Screen><ErrorState message="Could not load the goods receipt." onRetry={() => grQuery.refetch()} /></Screen>;

  const checked = returnItems(lines);
  const update = (grItemId: string, patch: Partial<ReturnLine>) => setLines((prev) => prev.map((l) => (l.grItemId === grItemId ? { ...l, ...patch } : l)));

  async function save() {
    if (!checked.items || !gr) return;
    if (!isOnline()) return void Alert.alert('You’re offline', 'Returns are saved only while connected.');
    try {
      const ret = await create.mutateAsync({ key, body: { goodsReceiptId: gr.id, ...(remarks.trim() ? { remarks: remarks.trim() } : {}), items: checked.items } });
      showToast(`Return ${ret.returnNumber} saved: add photos, then send it`);
      router.replace(`/supplier-returns/${ret.id}` as Href);
    } catch (error) {
      if (saveOutcome(error) === 'refused') Alert.alert('Not saved', getApiErrorMessage(error));
      else {
        setUnconfirmed(true);
        Alert.alert('Not confirmed', 'We couldn’t confirm the return was saved. Tap Save again to check: it won’t be saved twice.');
      }
    }
  }

  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView keyboardShouldPersistTaps="handled">
          <Card>
            <Text style={styles.strong}>{gr.grNumber}</Text>
            <Muted>{gr.supplierName}</Muted>
          </Card>
          {lines.map((line) => (
            <Card key={line.grItemId}>
              <Text style={styles.strong}>{line.label}</Text>
              <Muted>{`Received ${line.received}`}</Muted>
              <Input label="Send back" keyboardType="decimal-pad" value={line.quantity} placeholder="0" editable={!unconfirmed} onChangeText={(quantity) => update(line.grItemId, { quantity })} />
              {line.quantity.trim() && Number(line.quantity) > 0 ? (
                <>
                  <ChoiceChips options={REASONS} value={line.reason} onChange={(reason) => update(line.grItemId, { reason })} disabled={unconfirmed} />
                  {line.serialised ? (
                    <SerialLineButton label={line.label} quantity={line.quantity} mode="out" productId={gr.items.find((i) => i.id === line.grItemId)?.productId ?? ''} shopId={gr.shopId} value={line.serials ?? []} disabled={unconfirmed} onChange={(serials) => update(line.grItemId, { serials })} />
                  ) : null}
                </>
              ) : null}
            </Card>
          ))}
          <Input label="Remarks (optional)" value={remarks} onChangeText={setRemarks} editable={!unconfirmed} maxLength={500} />
          <View style={styles.save}>
            {checked.problem ? <Muted>{checked.problem}</Muted> : null}
            <Button label={unconfirmed ? 'Save again' : 'Save return'} onPress={save} loading={create.isPending} disabled={!!checked.problem || create.isPending} />
          </View>
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  strong: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  save: { marginTop: spacing.lg, marginBottom: spacing.xl, gap: spacing.sm },
});
