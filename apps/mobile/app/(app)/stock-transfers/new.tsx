import { useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductPicker } from '@/components/ProductPicker';
import { LineHeader } from '@/components/LineHeader';
import { ShopChips } from '@/components/ShopChips';
import { Button, Card, Input, KeyboardAvoider, Screen, Subtitle } from '@/components/ui';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { useCreateStockTransfer } from '@/hooks/use-stock-movements';
import type { Product } from '@/hooks/use-products';
import { useAuthStore } from '@/store/authStore';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { getApiErrorMessage } from '@/lib/api-error';
import { newIdempotencyKey } from '@/lib/idempotency';
import { localDateString } from '@/lib/local-date';
import { parseQuantity } from '@/lib/quantity';
import { spacing } from '@/theme';
import { showToast } from '@/components/Toast';
import { SerialLineButton } from '@/components/SerialLineButton';
import { useSerialsOn } from '@/hooks/use-serials';
import { serialProblem } from '@/lib/serials';

type Line = { productId: string; label: string; uom: string; quantity: string; available: number; serialised?: boolean; serials?: string[] };

export default function NewStockTransferScreen() {
  const user = useAuthStore((s) => s.user);
  const lockedShopId = defaultShopId(user);
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const [fromShopId, setFromShopId] = useState(lockedShopId);
  useSoleShop(shops, fromShopId, setFromShopId);
  const [toShopId, setToShopId] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [idempotencyKey] = useState(newIdempotencyKey);
  const create = useCreateStockTransfer();
  // Mobile 3.4: serial-numbered products send the serials that leave.
  const serialsOn = useSerialsOn();

  function changeFromShop(shopId: string) {
    if (shopId === fromShopId) return;
    setFromShopId(shopId);
    if (toShopId === shopId) setToShopId('');
    // Lines were chosen from the previous shop's stock.
    setLines([]);
  }

  function addProduct(product: Product) {
    setLines((prev) => {
      if (prev.some((l) => l.productId === product.id)) {
        return prev.map((l) =>
          l.productId === product.id ? { ...l, quantity: String((parseQuantity(l.quantity) || 0) + 1) } : l,
        );
      }
      return [
        ...prev,
        {
          productId: product.id,
          label: `${product.productCode} — ${product.description}`,
          uom: product.uom,
          quantity: '1',
          available: product.currentStock ?? product.totalStock ?? 0,
          serialised: serialsOn && Boolean(product.isSerialised),
          serials: [],
        },
      ];
    });
  }

  async function onSave() {
    if (!fromShopId || !toShopId) {
      Alert.alert('Shops required', 'Choose the shop to send from and the shop to send to.');
      return;
    }
    if (lines.length === 0) {
      Alert.alert('Lines required', 'Add at least one product.');
      return;
    }
    const bad = lines.find((l) => !(parseQuantity(l.quantity) > 0));
    if (bad) {
      Alert.alert('Check quantity', `${bad.label}: enter a quantity greater than 0.`);
      return;
    }
    const serialIssue = lines.map((l) => (l.serialised ? serialProblem(l.label, l.quantity, l.serials ?? []) : null)).find(Boolean);
    if (serialIssue) {
      Alert.alert('Serial numbers', serialIssue);
      return;
    }
    const over = lines.find((l) => parseQuantity(l.quantity) > l.available);
    if (over) {
      Alert.alert('Not enough stock', `${over.label}: only ${over.available} ${over.uom} available to send.`);
      return;
    }
    try {
      const transfer = await create.mutateAsync({
        fromShopId,
        toShopId,
        transferDate: localDateString(),
        notes: notes.trim() || undefined,
        items: lines.map((l) => ({ productId: l.productId, quantity: parseQuantity(l.quantity), uom: l.uom, ...(l.serialised ? { serialNumbers: l.serials ?? [] } : {}) })),
        idempotencyKey,
      });
      showToast('Transfer saved as draft');
      router.replace(`/stock-transfers/${transfer.id}` as Href);
    } catch (err) {
      Alert.alert('Could not save', getApiErrorMessage(err));
    }
  }

  return (
    <PermissionGate permission="stock_transfer:create">
      <Screen>
        <KeyboardAvoider>
          <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">

            <Subtitle>From</Subtitle>
            <ShopChips
              shops={shops}
              value={fromShopId}
              onChange={changeFromShop}
              disabled={isShopOnlyUser(user)}
            />

            <Subtitle>To</Subtitle>
            <ShopChips shops={shops} value={toShopId} onChange={setToShopId} exclude={fromShopId || undefined} />

            <Input placeholder="Notes (optional)" value={notes} onChangeText={setNotes} />

            <Subtitle>{`Lines (${lines.length})`}</Subtitle>
            {lines.map((line) => (
              <Card key={line.productId}>
                <LineHeader
                  title={line.label}
                  detail={`Available: ${line.available} ${line.uom}`}
                  onRemove={() => setLines((prev) => prev.filter((l) => l.productId !== line.productId))}
                />
                <Input
                  label={`Quantity (${line.uom})`}
                  keyboardType="decimal-pad"
                  value={line.quantity}
                  onChangeText={(q) =>
                    setLines((prev) => prev.map((l) => (l.productId === line.productId ? { ...l, quantity: q } : l)))
                  }
                  accessibilityLabel={`Quantity for ${line.label}`}
                />
                {line.serialised ? (
                  <SerialLineButton
                    label={line.label}
                    quantity={line.quantity}
                    mode="out"
                    productId={line.productId}
                    shopId={fromShopId || undefined}
                    value={line.serials ?? []}
                    onChange={(serials) => setLines((prev) => prev.map((l) => (l.productId === line.productId ? { ...l, serials } : l)))}
                  />
                ) : null}
              </Card>
            ))}

            <Subtitle>Add product</Subtitle>
            <ProductPicker shopId={fromShopId || undefined} onPick={addProduct} />

            <View style={styles.save}>
              <Button label="Save draft" onPress={onSave} loading={create.isPending} />
            </View>
          </ScrollView>
        </KeyboardAvoider>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  lineRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  qty: { flex: 1 },
  save: { marginTop: spacing.lg, marginBottom: spacing.xl },
});
