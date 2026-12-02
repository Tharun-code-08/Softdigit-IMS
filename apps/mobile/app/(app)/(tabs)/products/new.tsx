import { useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { ChoiceChips, ShopChips } from '@/components/ShopChips';
import { showToast } from '@/components/Toast';
import { Button, EmptyState, Input, KeyboardAvoider, Muted, Screen, Subtitle } from '@/components/ui';
import { useDashboard } from '@/hooks/use-dashboard';
import { findByCode, useCreateProduct } from '@/hooks/use-products';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { saveOutcome } from '@/lib/documents/save-outcome';
import { isOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { emptyProduct, PRODUCT_GST_RATES, productBody, suggestCode, UNITS, type ProductForm } from '@/lib/product-form';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

/**
 * Add a product on the phone (mobile audit: a new workspace could only add products on the website): name, code
 * (suggested from the name), unit, category, prices and GST, and the shop's opening stock and low-stock level.
 * The server checks the code is unique, the HSN code and the plan's limits.
 */
export default function NewProductScreen() {
  const user = useAuthStore((s) => s.user);
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const [shopId, setShopId] = useState(defaultShopId(user));
  useSoleShop(shops, shopId, setShopId);
  const categories = (useDashboard().data?.categoryBreakdown ?? []).map((c) => c.category).filter(Boolean).slice(0, 8);
  const [form, setForm] = useState<ProductForm>(emptyProduct);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const create = useCreateProduct();
  const set = (patch: Partial<ProductForm>) => setForm((f) => ({ ...f, ...patch }));
  const checked = productBody(form, shopId);

  if (!hasPermission(user, 'product:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t add products." />
      </Screen>
    );
  }

  /** Leaves the form and opens the product, with the list under it (so the product page has a way back). */
  function openSaved(id: string) {
    router.dismissTo('/products' as Href);
    router.push(`/products/${id}` as Href);
  }

  async function save() {
    if (!checked.body) return;
    if (!isOnline()) return void Alert.alert('You’re offline', 'Products are added only while connected.');
    const body = checked.body;
    try {
      const product = await create.mutateAsync(body);
      showToast(`${body.productCode} added`);
      openSaved(product.id);
    } catch (error) {
      if (saveOutcome(error) === 'refused') {
        // A retry after a lost answer finds the code taken by the product the first try made: open it.
        if (unconfirmed) {
          const made = await findByCode(body.productCode).catch(() => null);
          if (made) {
            showToast(`${body.productCode} added`);
            return openSaved(made.id);
          }
        }
        Alert.alert('Not added', getApiErrorMessage(error));
      } else {
        setUnconfirmed(true);
        Alert.alert('Not confirmed', 'We couldn’t confirm the product was added. Tap Save again to check: it won’t be added twice.');
      }
    }
  }

  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView keyboardShouldPersistTaps="handled">
          <Input label="Name" value={form.name} placeholder="Blue gel pen 0.5" maxLength={200} editable={!unconfirmed} onChangeText={(name) => set({ name })} />
          <Input
            label="Code"
            value={form.code}
            placeholder={suggestCode(form.name) || 'Made from the name'}
            autoCapitalize="characters"
            maxLength={40}
            editable={!unconfirmed}
            onChangeText={(code) => set({ code })}
          />
          <Muted>Leave the code empty to use the one shown. It must be new in your company.</Muted>

          <Subtitle>Unit</Subtitle>
          <ChoiceChips options={UNITS.map((u) => ({ value: u, label: u }))} value={(UNITS as readonly string[]).includes(form.unit) ? (form.unit as (typeof UNITS)[number]) : ''} onChange={(unit) => set({ unit })} disabled={unconfirmed} />

          <Input label="Category" value={form.category} placeholder="Stationery" maxLength={120} editable={!unconfirmed} onChangeText={(category) => set({ category })} />
          {categories.length ? <ChoiceChips options={categories.map((c) => ({ value: c, label: c }))} value={categories.includes(form.category) ? form.category : ''} onChange={(category) => set({ category })} disabled={unconfirmed} /> : null}

          <View style={styles.row}>
            <View style={styles.field}>
              <Input label="Selling price" keyboardType="decimal-pad" value={form.sellingPrice} placeholder="0.00" editable={!unconfirmed} onChangeText={(sellingPrice) => set({ sellingPrice })} />
            </View>
            <View style={styles.field}>
              <Input label="Purchase price" keyboardType="decimal-pad" value={form.purchasePrice} placeholder="Optional" editable={!unconfirmed} onChangeText={(purchasePrice) => set({ purchasePrice })} />
            </View>
          </View>

          <Subtitle>GST rate</Subtitle>
          <ChoiceChips options={PRODUCT_GST_RATES.map((r) => ({ value: r, label: `${r}%` }))} value={form.gstRate as (typeof PRODUCT_GST_RATES)[number]} onChange={(gstRate) => set({ gstRate })} disabled={unconfirmed} />
          <Input label="HSN code (optional)" keyboardType="number-pad" value={form.hsnCode} placeholder="4, 6 or 8 digits" maxLength={8} editable={!unconfirmed} onChangeText={(hsnCode) => set({ hsnCode })} />

          {shops.length > 1 ? (
            <>
              <Subtitle>Shop</Subtitle>
              <ShopChips shops={shops} value={shopId} onChange={setShopId} disabled={isShopOnlyUser(user) || unconfirmed} />
            </>
          ) : null}
          <View style={styles.row}>
            <View style={styles.field}>
              <Input label={`Opening stock (${form.unit || 'units'})`} keyboardType="decimal-pad" value={form.openingStock} editable={!unconfirmed} onChangeText={(openingStock) => set({ openingStock })} />
            </View>
            <View style={styles.field}>
              <Input label="Low-stock level" keyboardType="decimal-pad" value={form.minStock} placeholder="Optional" editable={!unconfirmed} onChangeText={(minStock) => set({ minStock })} />
            </View>
          </View>
          {Number(form.openingStock) > 0 ? (
            <View style={styles.row}>
              <View style={styles.field}>
                <Input label="Batch number (optional)" value={form.batchNumber} maxLength={60} editable={!unconfirmed} onChangeText={(batchNumber) => set({ batchNumber })} />
              </View>
              <View style={styles.field}>
                <Input label="Expiry date (optional)" value={form.expiryDate} placeholder="YYYY-MM-DD" maxLength={10} editable={!unconfirmed} onChangeText={(expiryDate) => set({ expiryDate })} />
              </View>
            </View>
          ) : null}
          <Muted>Opening stock is added to the shop as soon as the product is saved. Leave the expiry date empty for goods that don’t expire.</Muted>

          <View style={styles.save}>
            {checked.problem ? <Muted>{checked.problem}</Muted> : null}
            <Button label={unconfirmed ? 'Save again' : 'Save product'} onPress={() => void save()} loading={create.isPending} disabled={!!checked.problem || create.isPending} />
          </View>
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm },
  field: { flex: 1 },
  save: { marginTop: spacing.lg, marginBottom: spacing.xl, gap: spacing.sm },
});
