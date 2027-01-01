import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductPicker } from '@/components/ProductPicker';
import { SerialLineButton } from '@/components/SerialLineButton';
import { useSerialsOn } from '@/hooks/use-serials';
import { serialProblem } from '@/lib/serials';
import { ShopChips } from '@/components/ShopChips';
import { Button, Card, Input, Muted, Screen, Subtitle } from '@/components/ui';
import { UnknownSavePanel } from '@/components/UnknownSavePanel';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { damageKeys, useCreateDamagedStock, type CreateDamagePayload, type DamagedStock } from '@/hooks/use-stock-movements';
import { useSaveOnce } from '@/hooks/use-save-once';
import { useFormDraft } from '@/hooks/use-form-draft';
import type { Product } from '@/hooks/use-products';
import { useAuthStore } from '@/store/authStore';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { draftKey } from '@/lib/form-draft';
import { localDateString } from '@/lib/local-date';
import { parseQuantity } from '@/lib/quantity';
import { haptics } from '@/lib/haptics';
import { colors, spacing, typography } from '@/theme';
import { showToast } from '@/components/Toast';

const REASONS = ['Broken', 'Expired', 'Leaking', 'Water damage', 'Other'];

type DamageForm = { shopId: string; product: Product | null; quantity: string; reason: string; otherReason: string; remarks: string; serials: string[] };
/** What is sent, with the form it came from so that a held save can be shown again. */
type Body = { request: CreateDamagePayload; shown: DamageForm };

const emptyDamage = (shopId: string): DamageForm => ({ shopId, product: null, quantity: '1', reason: REASONS[0]!, otherReason: '', remarks: '', serials: [] });

export default function NewDamagedStockScreen() {
  const user = useAuthStore((s) => s.user);
  const lockedShopId = defaultShopId(user);
  const qc = useQueryClient();
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const [form, setForm] = useState<DamageForm>(() => emptyDamage(lockedShopId));
  const [problem, setProblem] = useState<string | null>(null);
  // Mobile 3.4: a serial-numbered product names the serials damaged.
  const serialsOn = useSerialsOn();
  const create = useCreateDamagedStock();

  const save = useSaveOnce<Body, DamagedStock>({
    form: 'damage-new',
    send: (body, key) => create.mutateAsync({ body: body.request, key }),
    onSaved: async (saved, screenOpen) => {
      await draft.clear();
      void qc.invalidateQueries({ queryKey: damageKeys.all });
      showToast('Damage report saved as draft');
      if (screenOpen()) router.replace(`/damaged-stock/${saved.via === 'send' ? saved.result.id : saved.id}` as Href);
    },
  });

  const draft = useFormDraft<DamageForm>({
    key: draftKey('damage-new', user),
    value: form,
    isEmpty: (f) => !f.product && !f.remarks.trim() && !f.otherReason.trim(),
    restore: useCallback((f: DamageForm) => setForm({ ...emptyDamage(lockedShopId), ...f }), [lockedShopId]),
  });

  // While the end of a save is not known, the form shows exactly what was sent.
  const held = save.unknown?.body.shown;
  const shown = held ?? form;
  useEffect(() => {
    if (save.unknown) setForm(save.unknown.body.shown);
    // Once for each held save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.unknown?.firstSentAt]);

  const set = (patch: Partial<DamageForm>) => {
    if (save.locked) return;
    setForm((f) => ({ ...f, ...patch }));
    setProblem(null);
    save.clearRefusal();
  };
  // Not through `set`: the shop can be known before an unfinished save has been looked for.
  useSoleShop(shops, form.shopId, (shopId) => setForm((f) => ({ ...f, shopId })));

  const { product } = shown;
  const serialised = serialsOn && Boolean(product?.isSerialised);
  const available = product ? (product.currentStock ?? product.totalStock ?? 0) : 0;
  // A warning only: the phone's figure may be old, and the server checks the stock.
  const over = !!product && parseQuantity(shown.quantity) > available;
  const wrong = save.refusal?.fields ?? {};

  async function onSave() {
    const qty = parseQuantity(form.quantity);
    const reason = form.reason === 'Other' ? form.otherReason.trim() : form.reason;
    const found = !form.shopId
      ? 'Choose the shop where the stock was damaged.'
      : !form.product
        ? 'Search for the damaged product and select it.'
        : !(qty > 0)
          ? 'Enter a quantity greater than 0.'
          : ((serialised ? serialProblem(form.product.productCode, form.quantity, form.serials) : null) ?? (reason ? null : 'Describe what happened to the stock.'));
    setProblem(found);
    if (found || !form.product) return haptics.error();
    await save.submit({
      request: {
        damageDate: localDateString(),
        shopId: form.shopId,
        productId: form.product.id,
        damagedQuantity: qty,
        ...(serialised ? { serialNumbers: form.serials } : {}),
        reason,
        ...(form.remarks.trim() ? { remarks: form.remarks.trim() } : {}),
      },
      shown: form,
    });
  }

  const startOver = async () => {
    await draft.clear();
    setProblem(null);
    setForm((f) => emptyDamage(f.shopId));
  };

  const message = save.refusal?.message ?? problem;

  return (
    <PermissionGate permission="damage:create">
      <Screen
        footer={
          <>
            {message ? <Text style={styles.error} accessibilityRole="alert">{message}</Text> : null}
            {save.unknown ? (
              <UnknownSavePanel save={save} what="damage report" onStartOver={startOver} />
            ) : (
              <Button label="Save draft" onPress={() => void onSave()} loading={save.busy} disabled={!save.ready || !draft.ready || save.locked} />
            )}
          </>
        }
      >
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <Subtitle>Shop</Subtitle>
          <ShopChips shops={shops} value={shown.shopId} onChange={(shopId) => set({ shopId, product: null, serials: [] })} disabled={isShopOnlyUser(user) || save.locked} />

          <Subtitle>Product</Subtitle>
          {product ? (
            <Card>
              <Text style={styles.productCode}>{product.productCode}</Text>
              <Muted>{product.description}</Muted>
              <Muted>{`In stock: ${available} ${product.uom}`}</Muted>
              {wrong.productId ? <Muted style={styles.error}>{wrong.productId}</Muted> : null}
              <Button label="Change product" variant="secondary" size="sm" disabled={save.locked} onPress={() => set({ product: null, serials: [] })} />
            </Card>
          ) : (
            <ProductPicker shopId={shown.shopId || undefined} onPick={(picked) => set({ product: picked })} />
          )}

          <Subtitle>{`Damaged quantity${product ? ` (${product.uom})` : ''}`}</Subtitle>
          <Input
            keyboardType="decimal-pad"
            value={shown.quantity}
            editable={!save.locked}
            error={wrong.damagedQuantity}
            onChangeText={(quantity) => set({ quantity })}
            accessibilityLabel="Damaged quantity"
          />
          {over && product ? <Muted style={styles.warning}>{`This phone shows only ${available} ${product.uom} in stock here.`}</Muted> : null}
          {product && serialised ? (
            <SerialLineButton label={product.productCode} quantity={shown.quantity} mode="out" productId={product.id} shopId={shown.shopId || undefined} value={shown.serials} onChange={(serials) => set({ serials })} disabled={save.locked} />
          ) : null}

          <Subtitle>Reason</Subtitle>
          <View style={styles.reasons} accessibilityRole="radiogroup">
            {REASONS.map((r) => {
              const selected = r === shown.reason;
              return (
                <Pressable
                  key={r}
                  onPress={() => set({ reason: r })}
                  disabled={save.locked}
                  style={[styles.chip, selected && styles.chipSelected]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected, disabled: save.locked }}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{r}</Text>
                </Pressable>
              );
            })}
          </View>
          {shown.reason === 'Other' ? (
            <Input placeholder="What happened?" value={shown.otherReason} editable={!save.locked} error={wrong.reason} onChangeText={(otherReason) => set({ otherReason })} />
          ) : null}

          <Input placeholder="Remarks (optional)" value={shown.remarks} editable={!save.locked} error={wrong.remarks} onChangeText={(remarks) => set({ remarks })} />
        </ScrollView>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  productCode: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  error: { color: colors.dangerSolid, fontSize: 14 },
  warning: { color: colors.warning, marginBottom: spacing.sm },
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
});
