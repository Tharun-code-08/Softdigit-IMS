import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductPicker } from '@/components/ProductPicker';
import { SerialLineButton } from '@/components/SerialLineButton';
import { useSerialsOn } from '@/hooks/use-serials';
import { serialProblem } from '@/lib/serials';
import { ShopChips } from '@/components/ShopChips';
import { Button, Card, Input, KeyboardAvoider, Muted, Screen, Subtitle } from '@/components/ui';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { useCreateDamagedStock } from '@/hooks/use-stock-movements';
import type { Product } from '@/hooks/use-products';
import { useAuthStore } from '@/store/authStore';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { getApiErrorMessage } from '@/lib/api-error';
import { localDateString } from '@/lib/local-date';
import { parseQuantity } from '@/lib/quantity';
import { colors, spacing, typography } from '@/theme';
import { showToast } from '@/components/Toast';

const REASONS = ['Broken', 'Expired', 'Leaking', 'Water damage', 'Other'];

export default function NewDamagedStockScreen() {
  const user = useAuthStore((s) => s.user);
  const lockedShopId = defaultShopId(user);
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const [shopId, setShopId] = useState(lockedShopId);
  useSoleShop(shops, shopId, setShopId);
  const [product, setProduct] = useState<Product | null>(null);
  const [quantity, setQuantity] = useState('1');
  const [reason, setReason] = useState(REASONS[0]);
  const [otherReason, setOtherReason] = useState('');
  const [remarks, setRemarks] = useState('');
  // Mobile 3.4: a serial-numbered product names the serials damaged.
  const serialsOn = useSerialsOn();
  const [serials, setSerials] = useState<string[]>([]);
  const serialised = serialsOn && Boolean(product?.isSerialised);
  const create = useCreateDamagedStock();
  const available = product ? (product.currentStock ?? product.totalStock ?? 0) : 0;

  async function onSave() {
    if (!shopId) {
      Alert.alert('Shop required', 'Choose the shop where the stock was damaged.');
      return;
    }
    if (!product) {
      Alert.alert('Product required', 'Search for the damaged product and select it.');
      return;
    }
    const qty = parseQuantity(quantity);
    if (!(qty > 0)) {
      Alert.alert('Check quantity', 'Enter a quantity greater than 0.');
      return;
    }
    if (qty > available) {
      Alert.alert('More than in stock', `Only ${available} ${product.uom} of ${product.productCode} is in stock here.`);
      return;
    }
    const serialIssue = serialised ? serialProblem(product.productCode, quantity, serials) : null;
    if (serialIssue) {
      Alert.alert('Serial numbers', serialIssue);
      return;
    }
    const finalReason = reason === 'Other' ? otherReason.trim() : reason;
    if (!finalReason) {
      Alert.alert('Reason required', 'Describe what happened to the stock.');
      return;
    }
    try {
      const report = await create.mutateAsync({
        damageDate: localDateString(),
        shopId,
        productId: product.id,
        damagedQuantity: qty,
        ...(serialised ? { serialNumbers: serials } : {}),
        reason: finalReason,
        remarks: remarks.trim() || undefined,
      });
      showToast('Damage report saved as draft');
      router.replace(`/damaged-stock/${report.id}` as Href);
    } catch (err) {
      Alert.alert('Could not save', getApiErrorMessage(err));
    }
  }

  return (
    <PermissionGate permission="damage:create">
      <Screen>
        <KeyboardAvoider>
          <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">

            <Subtitle>Shop</Subtitle>
            <ShopChips
              shops={shops}
              value={shopId}
              onChange={(id) => {
                setShopId(id);
                setProduct(null);
              }}
              disabled={isShopOnlyUser(user)}
            />

            <Subtitle>Product</Subtitle>
            {product ? (
              <Card>
                <Text style={styles.productCode}>{product.productCode}</Text>
                <Muted>{product.description}</Muted>
                <Muted>{`In stock: ${available} ${product.uom}`}</Muted>
                <Button
                  label="Change product"
                  variant="secondary"
                  size="sm"
                  onPress={() => {
                    setProduct(null);
                    setSerials([]);
                  }}
                />
              </Card>
            ) : (
              <ProductPicker shopId={shopId || undefined} onPick={setProduct} />
            )}

            <Subtitle>{`Damaged quantity${product ? ` (${product.uom})` : ''}`}</Subtitle>
            <Input
              keyboardType="decimal-pad"
              value={quantity}
              onChangeText={setQuantity}
              accessibilityLabel="Damaged quantity"
            />
            {product && serialised ? (
              <SerialLineButton label={product.productCode} quantity={quantity} mode="out" productId={product.id} shopId={shopId || undefined} value={serials} onChange={setSerials} />
            ) : null}

            <Subtitle>Reason</Subtitle>
            <View style={styles.reasons} accessibilityRole="radiogroup">
              {REASONS.map((r) => {
                const selected = r === reason;
                return (
                  <Pressable
                    key={r}
                    onPress={() => setReason(r)}
                    style={[styles.chip, selected && styles.chipSelected]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                  >
                    <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{r}</Text>
                  </Pressable>
                );
              })}
            </View>
            {reason === 'Other' ? (
              <Input placeholder="What happened?" value={otherReason} onChangeText={setOtherReason} />
            ) : null}

            <Input placeholder="Remarks (optional)" value={remarks} onChangeText={setRemarks} />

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
  productCode: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  reasons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.md },
  chip: {
    minHeight: 44,
    paddingHorizontal: spacing.base,
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  chipSelected: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  chipText: { fontSize: typography.size.base, color: colors.text },
  chipTextSelected: { color: colors.primary, fontWeight: typography.weight.semibold as '600' },
  save: { marginTop: spacing.lg, marginBottom: spacing.xl },
});
