import { useMemo, useRef, useState } from 'react';
import { useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Beside } from '@/components/Beside';
import { CompanyFields } from '@/components/CompanyFields';
import { confirmAction } from '@/components/ConfirmSheet';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { FormSection } from '@/components/FormSection';
import { EditFooter } from '@/components/kit/EditFooter';
import { TextField, YesNoField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { ProductFields } from '@/components/ProductFields';
import { ShopChips } from '@/components/ShopChips';
import { EmptyState, Muted, Screen } from '@/components/ui';
import { useEditForm } from '@/hooks/use-edit-form';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useProductRules } from '@/hooks/use-product-rules';
import { fetchProduct, patchProduct, refreshProducts, resolveProductStock, saveLevels, useProduct, type Product } from '@/hooks/use-products';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopScope } from '@/hooks/use-shop-scope';
import { describeError, NotSentError } from '@/lib/errors';
import { SavedInPart, type EditChange, type Opened } from '@/lib/kit/edit-rules';
import { rereadRecord } from '@/lib/kit/reread';
import { useIsOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { READ_ONLY_MESSAGE } from '@/lib/plan-wording';
import { changeProblems, changesPrice, clashQuestion, levelChanges, PRODUCT_LABELS, PRODUCT_SAME, productChanges, productEdit, realClashes, spelledAsTyped, versionOf, type Levels, type ProductEdit } from '@/lib/product-changes';
import { PRODUCT_NAMES } from '@/lib/product-form';
import { productKeys } from '@/lib/query-keys';
import { classifySaveError } from '@/lib/save-once';
import { useAuthStore } from '@/store/authStore';

/** Products › a product › Change product. */
export default function EditProductScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const query = useProduct(id);
  const product = query.data;

  if (!hasPermission(user, 'product:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t change products." />
      </Screen>
    );
  }
  // What an earlier version of the app kept of the product lacks some of its fields: it is read anew first.
  if (!product?.updatedAt) {
    return <Screen>{query.isError || !id ? <ErrorState message={id ? `Could not load this product. ${describeError(query.error).message}` : 'Open a product and choose Edit.'} onRetry={id ? () => void query.refetch() : undefined} /> : <DetailSkeleton />}</Screen>;
  }
  return <EditProduct key={product.id} product={product} />;
}

function EditProduct({ product }: { product: Product }) {
  const queryClient = useQueryClient();
  const isOnline = useIsOnline();
  const isReadOnly = useReadOnlyPlan();
  const { shops, shopId: workingShop } = useShopScope();
  /** The route for the levels of one shop. An older server takes new ones too, but cannot take one out. */
  const hasLevelsRoute = useServerCan('product-levels');
  const given = useProductRules();
  const ownRate = String(product.gstRate ?? 0);
  // The rate that it has stays a choice, also when the list of today does not have it any more.
  const rules = useMemo(() => (given.rates.includes(ownRate) ? given : { ...given, rates: [ownRate, ...given.rates] }), [given, ownRate]);

  const ownFields = rules.company.own;
  const openedFrom = (now: Product): Opened<ProductEdit> => ({ version: versionOf(now), values: productEdit(now, ownFields) });
  /** What is in the form, for what is asked and read while it is saved. */
  const inForm = useRef<{ typed: Partial<ProductEdit>; values: ProductEdit | null; before: ProductEdit | null }>({ typed: {}, values: null, before: null });
  async function read(): Promise<Opened<ProductEdit>> {
    const now = await rereadRecord(queryClient, productKeys.detail(product.id), () => fetchProduct(product.id));
    if (!now) throw new NotSentError('This product is no longer there.');
    const { version, values: saved } = openedFrom(now);
    return { version, values: spelledAsTyped(saved, inForm.current.typed, rules) };
  }

  /** First the product, then the levels, each shop by itself. What `now` has already is not sent again, so a second try asks for nothing twice. */
  async function send({ typed, opened: { values: now } }: EditChange<ProductEdit>): Promise<void> {
    const changes = productChanges(now, typed, rules);
    let isPartSaved = Object.keys(changes).length > 0;
    if (isPartSaved) await patchProduct(product.id, changes);
    for (const { shopId, changes: levels } of levelChanges(now.levels, typed.levels ?? {})) {
      const shop = shops.find((one) => one.id === shopId);
      if (!shop) continue;
      try {
        await saveLevels(product, shop, levels, hasLevelsRoute);
      } catch (error) {
        // Without an answer the product is read, and says what became of it.
        if (!isPartSaved || classifySaveError(error, false).end !== 'refused') throw error;
        throw new SavedInPart(`Saved. The stock levels of ${shop.shopName} were not: ${describeError(error).message}`);
      }
      isPartSaved = true;
    }
  }

  const form = useEditForm<ProductEdit>({
    form: `product-edit:${product.id}`,
    opened: openedFrom(product),
    read,
    send,
    askFirst: async (clashes, now) => {
      const { typed: changed, values: mine, before } = inForm.current;
      const question = clashQuestion(realClashes(clashes, changed, before ?? now, now), now, mine ?? now);
      return question === null || confirmAction({ title: 'Changed meanwhile', message: question, confirmLabel: 'Save', cancelLabel: 'Back' });
    },
    what: 'product',
    saved: 'Product changed',
    onSaved: async () => {
      // The page below shows it as it is now.
      await read().catch(() => undefined);
      void refreshProducts();
    },
    route: `/products/${product.id}` as Href,
    labels: PRODUCT_LABELS,
    names: PRODUCT_NAMES,
    groups: ['own', 'levels'],
    company: rules.company,
    same: PRODUCT_SAME,
  });
  const { values, typed, opened, locked } = form;
  inForm.current = { typed, values, before: opened.values };

  // Only shops that keep the product have levels, and only those where this person may act can be changed.
  const keptIn = shops.filter(({ id }) => id in opened.values.levels);
  const [picked, setPicked] = useState(workingShop);
  const shop = keptIn.find(({ id }) => id === picked) ?? keptIn[0];

  async function save(): Promise<void> {
    const wrong = changeProblems(opened.values, typed, { ...rules, canClear: hasLevelsRoute });
    if (Object.keys(wrong).length > 0) {
      const shopsWithMarks = Object.keys(wrong).flatMap((name) => (name.startsWith('levels.') ? [name.split('.')[1]] : []));
      if (shopsWithMarks.length > 0 && !shopsWithMarks.includes(shop?.id ?? '')) setPicked(shopsWithMarks[0]);
      form.mark(wrong);
      return;
    }
    const stock = resolveProductStock(product);
    if (typed.isActive === false && stock > 0) {
      const isSure = await confirmAction({ title: `Switch ${product.productCode} off?`, message: `${stock} ${product.uom} are still in stock. Switched-off products can’t be sold, bought or counted.`, confirmLabel: 'Switch off', tone: 'danger', icon: 'power-outline' });
      if (!isSure) return;
    }
    await form.submit();
  }

  const reason = isReadOnly ? READ_ONLY_MESSAGE : isOnline ? null : 'You’re offline. What you changed is kept on this phone.';
  const isPriceChanged = changesPrice(productChanges(opened.values, typed, rules));

  return (
    <FormPage
      form={form}
      hidesKeyboard
      aboveTabBar
      foot={
        <>
          {isPriceChanged && !reason && !locked ? <Muted>A changed price asks you to confirm it’s you.</Muted> : null}
          <EditFooter {...form.foot} label="Save changes" onSave={() => void save()} reason={reason} />
        </>
      }
    >
      <ProductFields
        values={values}
        onChange={form.set}
        errorOf={(name) => form.field(name).error}
        disabled={locked}
        rules={rules}
        isNew={false}
        afterName={
          <>
            <DetailField label="Code" value={product.productCode} />
            <DetailField label="Unit" value={product.uom} />
            <Muted>Change the unit on the website.</Muted>
          </>
        }
      />

      <CompanyFields own={ownFields} value={typed.own ?? {}} stored={opened.values.stored} onChange={(own) => form.set({ own })} errors={form.groupErrors('own')} disabled={locked} />

      <FormSection title="On or off">
        <YesNoField label="Active" hint="Switched-off products can’t be sold, bought or counted." {...form.field('isActive')} />
      </FormSection>

      {shop ? (
        <FormSection title={shops.length > 1 ? `Stock levels in ${shop.shopName}` : 'Stock levels'} hint="At the low-stock level or under it, the product is listed as low on stock.">
          {keptIn.length > 1 ? <ShopChips shops={keptIn} value={shop.id} onChange={setPicked} /> : null}
          <LevelFields
            key={shop.id}
            value={{ ...opened.values.levels[shop.id], ...typed.levels?.[shop.id] }}
            onChange={(more) => form.set({ levels: { ...typed.levels, [shop.id]: { ...typed.levels?.[shop.id], ...more } } })}
            errorOf={(name) => form.groupErrors('levels')[`${shop.id}.${name}`]}
            disabled={locked}
            unit={product.uom}
          />
        </FormSection>
      ) : null}
    </FormPage>
  );
}

function LevelFields({ value, onChange, errorOf, disabled, unit }: { value: Partial<Levels>; onChange: (more: Partial<Levels>) => void; errorOf: (name: keyof Levels) => string | undefined; disabled: boolean; unit: string }) {
  const field = (name: keyof Levels) => ({ value: value[name] ?? '', onChange: (typed: string) => onChange({ [name]: typed }), error: errorOf(name), disabled, keyboardType: 'decimal-pad' as const });
  return (
    <>
      <Beside>
        <TextField label={`Low-stock level (${unit})`} {...field('minStock')} placeholder="0" />
        <TextField label={`Maximum (${unit})`} {...field('maxStock')} placeholder="None" />
      </Beside>
      <TextField label={`Reorder quantity (${unit})`} {...field('reorderQty')} placeholder="None" />
    </>
  );
}
