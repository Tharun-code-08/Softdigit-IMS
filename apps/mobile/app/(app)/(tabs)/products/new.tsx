import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { ChoiceChips, ShopChips } from '@/components/ShopChips';
import { SelectField } from '@/components/SelectField';
import { showToast } from '@/components/Toast';
import { UnknownSavePanel } from '@/components/UnknownSavePanel';
import { Button, EmptyState, Input, Muted, Screen, Subtitle } from '@/components/ui';
import { useBusinessTemplate, useGstRates, useGstRules, useHsnSearch, useProductCategories } from '@/hooks/use-catalogue';
import { productKeys, useCreateProduct, type CreatedProduct } from '@/hooks/use-products';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useSaveOnce } from '@/hooks/use-save-once';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { renameFields } from '@/lib/errors';
import { draftKey } from '@/lib/form-draft';
import { suggestGst } from '@/lib/gst';
import { hasPermission } from '@/lib/permissions';
import { emptyProduct, productBody, suggestCode, UNITS, type ProductBody, type ProductForm } from '@/lib/product-form';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

/** The server's field names as this form names them. */
const SERVER_FIELDS = {
  productCode: 'code',
  description: 'name',
  uom: 'unit',
  'plants.0.openingStock': 'openingStock',
  'plants.0.minStockLevel': 'minStock',
  'plants.0.batchNumber': 'batchNumber',
  'plants.0.expiryDate': 'expiryDate',
};

type Entry = { form: ProductForm; shopId: string };
/** What is sent, with the form it came from so that a held save can be shown again. */
type Body = { request: ProductBody; shown: Entry };

/**
 * Add a product on the phone: name, code (suggested from the name), unit, category, prices and GST, and the shop's
 * opening stock and low-stock level. The server checks the code is unique, the HSN code and the plan's limits.
 */
export default function NewProductScreen() {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const [entry, setEntry] = useState<Entry>(() => ({ form: emptyProduct, shopId: defaultShopId(user) }));
  const [hsnSearch, setHsnSearch] = useState('');
  const create = useCreateProduct();
  const categories = useProductCategories().data ?? [];
  const rates = useGstRates();
  const gstRules = useGstRules().data;
  const template = useBusinessTemplate();
  const hsn = useHsnSearch(hsnSearch);

  const save = useSaveOnce<Body, CreatedProduct>({
    form: 'product-new',
    send: (body, key) => create.mutateAsync({ key, body: body.request }),
    onSaved: async (saved, screenOpen) => {
      await draft.clear();
      void qc.invalidateQueries({ queryKey: productKeys.all });
      const id = saved.via === 'send' ? saved.result.id : saved.id;
      // The rate the server gave it is said, as it may have suggested one.
      const rate = saved.via === 'send' && saved.result.gstRate !== undefined ? ` · GST ${Number(saved.result.gstRate)}%` : '';
      showToast(saved.via === 'send' ? `${saved.result.productCode} added${rate}` : 'Product added');
      setEntry((e) => ({ form: emptyProduct, shopId: e.shopId }));
      if (!screenOpen()) {
        // The tab was left: nobody is moved, and the emptied form takes the next product.
        save.again();
        return;
      }
      // The product opens with the list under it, so its page has a way back.
      router.dismissTo('/products' as Href);
      router.push(`/products/${id}` as Href);
    },
  });

  const draft = useFormDraft<Entry>({
    key: draftKey('product-new', user),
    value: entry,
    isEmpty: (e) => !e.form.name.trim() && !e.form.code.trim() && !e.form.sellingPrice.trim(),
    restore: useCallback((e: Entry) => setEntry((now) => ({ form: { ...emptyProduct, ...e.form }, shopId: e.shopId || now.shopId })), []),
  });

  // While the end of a save is not known, the form shows exactly what was sent.
  const { form, shopId } = save.unknown?.body.shown ?? entry;
  useEffect(() => {
    if (save.unknown) setEntry(save.unknown.body.shown);
    // Once for each held save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.unknown?.firstSentAt]);

  const set = (patch: Partial<ProductForm>) => {
    if (save.locked) return;
    setEntry((e) => ({ ...e, form: { ...e.form, ...patch } }));
    save.clearRefusal();
  };
  // Not through `set`: the shop can be known before an unfinished save has been looked for.
  useSoleShop(shops, shopId, (id) => setEntry((e) => ({ ...e, shopId: id })));
  const checked = productBody(form, shopId, rates);
  const wrong = renameFields(save.refusal?.fields ?? {}, SERVER_FIELDS);
  const suggestion = suggestGst(gstRules, { name: form.name, category: form.category, template });
  const locked = save.locked;

  if (!hasPermission(user, 'product:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t add products." />
      </Screen>
    );
  }

  const startOver = async () => {
    await draft.clear();
    setHsnSearch('');
    setEntry((e) => ({ form: emptyProduct, shopId: e.shopId }));
  };

  async function submit() {
    if (!checked.body) return;
    await save.submit({ request: checked.body, shown: entry });
  }

  return (
    <Screen
      aboveTabBar
      footer={
        <>
          {save.refusal ? <Text style={styles.error} accessibilityRole="alert">{save.refusal.message}</Text> : checked.problem ? <Muted>{checked.problem}</Muted> : null}
          {save.unknown ? (
            <UnknownSavePanel save={save} what="product" onStartOver={startOver} />
          ) : (
            <Button label="Save product" onPress={() => void submit()} loading={save.busy} disabled={!!checked.problem || !save.ready || !draft.ready || locked} />
          )}
        </>
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled">
        <Input label="Name" error={wrong.name} value={form.name} placeholder="Blue gel pen 0.5" maxLength={200} editable={!locked} onChangeText={(name) => set({ name })} />
        <Input
          label="Code"
          error={wrong.code}
          value={form.code}
          placeholder={suggestCode(form.name) || 'Made from the name'}
          autoCapitalize="characters"
          maxLength={40}
          editable={!locked}
          onChangeText={(code) => set({ code })}
        />
        <Muted>Leave the code empty to use the one shown. It must be new in your company.</Muted>

        <Subtitle>Unit</Subtitle>
        <ChoiceChips options={UNITS.map((u) => ({ value: u, label: u }))} value={(UNITS as readonly string[]).includes(form.unit) ? (form.unit as (typeof UNITS)[number]) : ''} onChange={(unit) => set({ unit })} disabled={locked} />

        {categories.length ? (
          <SelectField label="Category" placeholder="Choose a category" value={categories.includes(form.category) ? form.category : ''} options={categories.map((c) => ({ value: c, label: c }))} disabled={locked} onChange={(category) => set({ category })} />
        ) : null}
        <Input label={categories.length ? 'Or type another category' : 'Category'} error={wrong.category} value={categories.includes(form.category) ? '' : form.category} placeholder="Stationery" maxLength={120} editable={!locked} onChangeText={(category) => set({ category })} />

        <View style={styles.row}>
          <View style={styles.field}>
            <Input label="Selling price" error={wrong.sellingPrice} keyboardType="decimal-pad" value={form.sellingPrice} placeholder="0.00" editable={!locked} onChangeText={(sellingPrice) => set({ sellingPrice })} />
          </View>
          <View style={styles.field}>
            <Input label="Purchase price" error={wrong.purchasePrice} keyboardType="decimal-pad" value={form.purchasePrice} placeholder="Optional" editable={!locked} onChangeText={(purchasePrice) => set({ purchasePrice })} />
          </View>
        </View>

        <Subtitle>GST rate</Subtitle>
        <ChoiceChips
          options={[{ value: '', label: suggestion ? `Suggested (${suggestion.rate}%)` : 'Suggested' }, ...rates.map((r) => ({ value: r, label: `${r}%` }))]}
          value={form.gstRate}
          onChange={(gstRate) => set({ gstRate })}
          disabled={locked}
        />
        <Muted>
          {form.gstRate
            ? `GST ${form.gstRate}% will be saved.`
            : suggestion
              ? `GST ${suggestion.rate}% is expected, from ${suggestion.why}. Pick a rate if that is wrong.`
              : 'The server picks the rate from the name and category. Pick one to choose it yourself.'}
        </Muted>
        {wrong.gstRate ? <Muted style={styles.error}>{wrong.gstRate}</Muted> : null}

        <Input label="HSN code (optional)" error={wrong.hsnCode} keyboardType="number-pad" value={form.hsnCode} placeholder="4, 6 or 8 digits" maxLength={8} editable={!locked} onChangeText={(hsnCode) => set({ hsnCode })} />
        {!locked && (form.name.trim().length >= 3 || form.hsnCode.trim().length >= 3) ? (
          <Button label="Find the HSN code" variant="ghost" size="sm" onPress={() => setHsnSearch(form.hsnCode.trim().length >= 3 ? form.hsnCode : form.name)} />
        ) : null}
        {hsnSearch ? (
          <View>
            {hsn.isFetching ? <Muted>Searching…</Muted> : null}
            {hsn.isError ? <Muted style={styles.error}>The HSN search did not answer. Type the code.</Muted> : null}
            {hsn.data && !hsn.data.length ? <Muted>No code found for that. Type it.</Muted> : null}
            {(hsn.data ?? []).filter((m) => /^\d{4}(\d{2}){0,2}$/.test(m.code)).slice(0, 8).map((m) => (
              <Pressable
                key={m.code}
                style={styles.hsn}
                accessibilityRole="button"
                onPress={() => {
                  set({ hsnCode: m.code });
                  setHsnSearch('');
                }}
              >
                <Text style={styles.hsnCode}>{m.code}</Text>
                <Muted>{m.description}</Muted>
              </Pressable>
            ))}
          </View>
        ) : null}

        {shops.length > 1 ? (
          <>
            <Subtitle>Shop</Subtitle>
            <ShopChips shops={shops} value={shopId} onChange={(id) => (locked ? undefined : setEntry((e) => ({ ...e, shopId: id })))} disabled={isShopOnlyUser(user) || locked} />
          </>
        ) : null}
        <View style={styles.row}>
          <View style={styles.field}>
            <Input label={`Opening stock (${form.unit || 'units'})`} error={wrong.openingStock} keyboardType="decimal-pad" value={form.openingStock} editable={!locked} onChangeText={(openingStock) => set({ openingStock })} />
          </View>
          <View style={styles.field}>
            <Input label="Low-stock level" error={wrong.minStock} keyboardType="decimal-pad" value={form.minStock} placeholder="Optional" editable={!locked} onChangeText={(minStock) => set({ minStock })} />
          </View>
        </View>
        {Number(form.openingStock) > 0 ? (
          <View style={styles.row}>
            <View style={styles.field}>
              <Input label="Batch number (optional)" error={wrong.batchNumber} value={form.batchNumber} maxLength={60} editable={!locked} onChangeText={(batchNumber) => set({ batchNumber })} />
            </View>
            <View style={styles.field}>
              <Input label="Expiry date (optional)" error={wrong.expiryDate} value={form.expiryDate} placeholder="YYYY-MM-DD" maxLength={10} editable={!locked} onChangeText={(expiryDate) => set({ expiryDate })} />
            </View>
          </View>
        ) : null}
        <Muted>Opening stock is added to the shop as soon as the product is saved. Leave the expiry date empty for goods that don’t expire.</Muted>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm },
  field: { flex: 1 },
  error: { color: colors.dangerSolid, fontSize: 14 },
  hsn: { minHeight: 44, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.borderLight },
  hsnCode: { fontSize: typography.size.base, color: colors.text, fontWeight: '600' },
});
