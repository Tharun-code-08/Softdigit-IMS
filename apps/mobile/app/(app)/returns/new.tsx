import { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductPicker } from '@/components/ProductPicker';
import { SerialLineButton } from '@/components/SerialLineButton';
import { useSerialsOn } from '@/hooks/use-serials';
import { serialProblem } from '@/lib/serials';
import { CustomerPicker } from '@/components/CustomerPicker';
import { LineHeader } from '@/components/LineHeader';
import { SaveFooter } from '@/components/SaveFooter';
import { ShopChips } from '@/components/ShopChips';
import { Button, Card, Input, Muted, Screen, Subtitle } from '@/components/ui';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { useCreateCustomerReturn, type CreateCustomerReturnPayload, type CustomerReturn, type ReturnCondition } from '@/hooks/use-customer-returns';
import { useSaveOnce } from '@/hooks/use-save-once';
import type { Customer } from '@/hooks/use-master-data';
import type { Product } from '@/hooks/use-products';
import { useAuthStore } from '@/store/authStore';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { formatCurrency } from '@/lib/format';
import { localDateString } from '@/lib/local-date';
import { parseQuantity } from '@/lib/quantity';
import { colors, spacing, typography } from '@/theme';
import { showToast } from '@/components/Toast';

type Line = {
  productId: string;
  label: string;
  uom: string;
  quantity: string;
  unitPrice: string;
  condition: ReturnCondition;
  /** Mobile 3.4: the serials coming back (a serial-numbered product). */
  serialised?: boolean;
  serials?: string[];
};

type Shown = { shopId: string; customer: Customer | null; reason: string; lines: Line[] };

const CONDITIONS: { key: ReturnCondition; label: string }[] = [
  { key: 'SELLABLE', label: 'Back to stock' },
  { key: 'DAMAGED', label: 'Damaged' },
];

export default function NewCustomerReturnScreen() {
  const user = useAuthStore((s) => s.user);
  const lockedShopId = defaultShopId(user);
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const [shopId, setShopId] = useState(lockedShopId);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const create = useCreateCustomerReturn();
  const serialsOn = useSerialsOn();
  const queryClient = useQueryClient();
  const save = useSaveOnce<{ request: CreateCustomerReturnPayload; shown: Shown }, CustomerReturn>({
    form: 'customer-return-new',
    send: (body, key) => create.mutateAsync({ key, payload: body.request }),
    onSaved: (saved, screenOpen) => {
      // Found by asking: the lists have not heard of it yet.
      if (saved.via === 'check') void queryClient.invalidateQueries();
      showToast('Return saved as draft');
      if (screenOpen()) router.replace(`/returns/${saved.via === 'send' ? saved.result.id : saved.id}` as Href);
    },
  });
  const locked = save.locked;
  useSoleShop(shops, shopId, setShopId);

  // A save from an earlier visit that got no answer: the form shows what was sent.
  useEffect(() => {
    if (!save.unknown) return;
    const sent = save.unknown.body.shown;
    setShopId(sent.shopId);
    setCustomer(sent.customer);
    setReason(sent.reason);
    setLines(sent.lines);
    // Once for each held save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.unknown?.firstSentAt]);

  const update = (productId: string, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l) => (l.productId === productId ? { ...l, ...patch } : l)));

  function addProduct(product: Product) {
    setLines((prev) =>
      prev.some((l) => l.productId === product.id)
        ? prev.map((l) =>
            l.productId === product.id ? { ...l, quantity: String((parseQuantity(l.quantity) || 0) + 1) } : l,
          )
        : [
            ...prev,
            {
              productId: product.id,
              label: `${product.productCode} — ${product.description}`,
              uom: product.uom,
              quantity: '1',
              unitPrice: String(product.sellingPrice ?? 0),
              condition: 'SELLABLE',
              serialised: serialsOn && Boolean(product.isSerialised),
              serials: [],
            },
          ],
    );
  }

  const total = lines.reduce((sum, l) => sum + (parseQuantity(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0);

  function onSave() {
    if (!shopId) {
      Alert.alert('Shop required', 'Choose the shop receiving the return.');
      return;
    }
    if (!customer) {
      Alert.alert('Customer required', 'Search for the customer and select them.');
      return;
    }
    if (lines.length === 0) {
      Alert.alert('Lines required', 'Add at least one returned product.');
      return;
    }
    const badQty = lines.find((l) => !(parseQuantity(l.quantity) > 0));
    if (badQty) {
      Alert.alert('Check quantity', `${badQty.label}: enter a quantity greater than 0.`);
      return;
    }
    const badPrice = lines.find((l) => !Number.isFinite(Number(l.unitPrice)) || Number(l.unitPrice) < 0 || l.unitPrice.trim() === '');
    if (badPrice) {
      Alert.alert('Check price', `${badPrice.label}: enter the unit price being refunded.`);
      return;
    }
    const serialIssue = lines.map((l) => (l.serialised ? serialProblem(l.label, l.quantity, l.serials ?? []) : null)).find(Boolean);
    if (serialIssue) {
      Alert.alert('Serial numbers', serialIssue);
      return;
    }
    void save.submit({
      request: {
        customerId: customer.id,
        shopId,
        returnDate: localDateString(),
        reason: reason.trim() || undefined,
        items: lines.map((l) => ({
          productId: l.productId,
          quantity: parseQuantity(l.quantity),
          unitPrice: Number(l.unitPrice),
          uom: l.uom,
          condition: l.condition,
          ...(l.serialised ? { serialNumbers: l.serials ?? [] } : {}),
        })),
      },
      shown: { shopId, customer, reason, lines },
    });
  }

  const startOver = () => {
    setCustomer(null);
    setReason('');
    setLines([]);
  };

  return (
    <PermissionGate permission="shop:write">
      <Screen footer={<SaveFooter save={save} what="return" label="Save draft" onSave={onSave} onStartOver={startOver} />}>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">

          <Subtitle>Shop</Subtitle>
          <ShopChips shops={shops} value={shopId} onChange={setShopId} disabled={isShopOnlyUser(user) || locked} />

          <Subtitle>Customer</Subtitle>
          {customer ? (
            <Card>
              <Text style={styles.name}>{customer.customerName}</Text>
              <Muted>{[customer.customerCode, customer.phone].filter(Boolean).join(' · ')}</Muted>
              {locked ? null : <Button label="Change customer" variant="secondary" size="sm" onPress={() => setCustomer(null)} />}
            </Card>
          ) : locked ? null : (
            <CustomerPicker onPick={setCustomer} />
          )}

          <Input placeholder="Reason for return (optional)" value={reason} editable={!locked} onChangeText={setReason} />

          <Subtitle>{`Returned items (${lines.length})`}</Subtitle>
          {lines.map((line) => (
            <Card key={line.productId}>
              <LineHeader
                title={line.label}
                onRemove={locked ? undefined : () => setLines((prev) => prev.filter((l) => l.productId !== line.productId))}
              />
              <View style={styles.row}>
                <View style={styles.field}>
                  <Input
                    label={`Quantity (${line.uom})`}
                    keyboardType="decimal-pad"
                    value={line.quantity}
                    editable={!locked}
                    onChangeText={(quantity) => update(line.productId, { quantity })}
                    accessibilityLabel={`Quantity for ${line.label}`}
                  />
                </View>
                <View style={styles.field}>
                  <Input
                    label="Unit price"
                    keyboardType="decimal-pad"
                    value={line.unitPrice}
                    editable={!locked}
                    onChangeText={(unitPrice) => update(line.productId, { unitPrice })}
                    accessibilityLabel={`Unit price for ${line.label}`}
                  />
                </View>
              </View>
              {line.serialised ? (
                <SerialLineButton
                  label={line.label}
                  quantity={line.quantity}
                  mode="in"
                  productId={line.productId}
                  shopId={shopId || undefined}
                  value={line.serials ?? []}
                  disabled={locked}
                  onChange={(serials) => update(line.productId, { serials })}
                />
              ) : null}
              <View style={styles.conditions} accessibilityRole="radiogroup">
                {CONDITIONS.map((c) => {
                  const selected = line.condition === c.key;
                  return (
                    <Pressable
                      key={c.key}
                      onPress={() => !locked && update(line.productId, { condition: c.key })}
                      style={[styles.chip, selected && styles.chipSelected]}
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                    >
                      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{c.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </Card>
          ))}
          {lines.length > 0 ? <Muted style={styles.total}>{`Refund value: ${formatCurrency(total)}`}</Muted> : null}

          {locked ? null : (
            <>
              <Subtitle>Add product</Subtitle>
              <ProductPicker shopId={shopId || undefined} onPick={addProduct} />
            </>
          )}
        </ScrollView>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  row: { flexDirection: 'row', gap: spacing.md },
  field: { flex: 1 },
  conditions: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.sm },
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
  total: { marginBottom: spacing.md, textAlign: 'right' },
});
