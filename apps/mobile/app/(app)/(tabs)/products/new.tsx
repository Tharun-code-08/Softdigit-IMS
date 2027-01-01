import { useEffect, useRef, useState } from 'react';
import { router, type Href } from 'expo-router';
import { Beside } from '@/components/Beside';
import { CompanyFields } from '@/components/CompanyFields';
import { FormSection } from '@/components/FormSection';
import { DayField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { ProductFields } from '@/components/ProductFields';
import { ProductPhotoField } from '@/components/ProductPhotoField';
import { SaveFooter } from '@/components/SaveFooter';
import { SelectField } from '@/components/SelectField';
import { ShopChips } from '@/components/ShopChips';
import { EmptyState, Muted, Screen } from '@/components/ui';
import { useUnits } from '@/hooks/use-catalogue';
import { useCreateForm } from '@/hooks/use-create-form';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { sendProductPhoto } from '@/hooks/use-product-photo';
import { useProductRules } from '@/hooks/use-product-rules';
import { postProduct, refreshProducts, type Product } from '@/hooks/use-products';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useSoleShop } from '@/hooks/use-shops';
import type { LocalPhoto } from '@/lib/chat-photos';
import { useIsOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { READ_ONLY_MESSAGE } from '@/lib/plan-wording';
import { emptyProduct, isEmptyProduct, PRODUCT_NAMES, productBody, productProblems, quantityOf, restoredProduct, suggestCode, unitChoices, type ProductBody, type ProductForm } from '@/lib/product-form';
import { useAuthStore } from '@/store/authStore';

/** The rate the server gave it is said, as it may have picked one. */
const savedText = (product: Product | null) => (product ? `${product.productCode} added${product.gstRate === undefined ? '' : ` · GST ${product.gstRate}%`}` : 'Product added');

/**
 * Products › New product. The server checks the code, the HSN code and the limits of the plan. The photo is sent once the product
 * is there.
 */
export default function NewProductScreen() {
  const user = useAuthStore((s) => s.user);
  const isOnline = useIsOnline();
  const isReadOnly = useReadOnlyPlan();
  const scope = useShopScope();
  const rules = useProductRules();
  const units = useUnits();
  const [photo, setPhoto] = useState<LocalPhoto | null>(null);

  const form = useCreateForm<ProductForm, ProductBody, Product>({
    form: 'product-new',
    start: () => emptyProduct(scope.shopId),
    isEmpty: isEmptyProduct,
    restore: restoredProduct,
    send: postProduct,
    what: 'product',
    saved: savedText,
    onSaved: (id, _product, isHere) => {
      void refreshProducts();
      if (photo) void sendProductPhoto(id, photo);
      setPhoto(null);
      if (!isHere) return;
      // Not by `route`: the product opens with the list under it, also when this form was opened from Home.
      router.dismissTo('/products' as Href);
      router.push(`/products/${id}` as Href);
    },
    names: PRODUCT_NAMES,
    groups: ['own'],
    company: rules.company,
  });
  const { values, locked, isFresh } = form;
  // The photo is not part of the draft, so it goes by itself when that is thrown away.
  const isBroughtBack = form.broughtBack !== null;
  const wasBroughtBack = useRef(false);
  useEffect(() => {
    if (wasBroughtBack.current && !isBroughtBack && isFresh) setPhoto(null);
    wasBroughtBack.current = isBroughtBack;
  }, [isBroughtBack, isFresh]);
  useSoleShop(scope.shops, values.shopId, (shopId) => form.fillOver({ shopId }));

  if (!hasPermission(user, 'product:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t add products." />
      </Screen>
    );
  }

  async function startOver() {
    setPhoto(null);
    await form.startOver();
  }
  const save = () => form.submit(productBody(values, rules), productProblems(values, rules));
  const reason = isReadOnly ? READ_ONLY_MESSAGE : isOnline ? null : 'You’re offline. What you typed is kept on this phone until you’re connected.';
  const hasOpeningStock = (quantityOf(values.openingStock) ?? 0) > 0;
  const unit = values.unit || 'units';

  return (
    <FormPage form={form} hidesKeyboard aboveTabBar foot={<SaveFooter {...form.foot} onStartOver={startOver} label="Save product" onSave={() => void save()} reason={reason} />}>
      <ProductPhotoField photo={photo} onChange={setPhoto} disabled={locked} />
      <ProductFields
        values={values}
        onChange={form.set}
        errorOf={(name) => form.field(name).error}
        disabled={locked}
        rules={rules}
        isNew
        afterName={
          <>
            <TextField
              label="Code"
              {...form.field('code')}
              placeholder={rules.makesCode ? 'The next code' : suggestCode(values.name) || 'Made from the name'}
              autoCapitalize="characters"
              maxLength={40}
              hint={rules.makesCode ? 'Leave it empty to get the next code.' : 'Leave it empty to use the one shown. It must be new in your company.'}
            />
            <SelectField label="Unit" required {...form.field('unit')} options={unitChoices(units, values.unit)} />
          </>
        }
      />

      <FormSection title="Opening stock" hint="It is added to the shop as soon as the product is saved.">
        {scope.shops.length > 1 || form.field('shopId').error ? (
          <MarkedGroup error={form.field('shopId').error}>
            <ShopChips shops={scope.shops} value={values.shopId} onChange={form.field('shopId').onChange} disabled={locked} />
          </MarkedGroup>
        ) : null}
        <Beside>
          <TextField label={`Opening stock (${unit})`} {...form.field('openingStock')} keyboardType="decimal-pad" />
          <TextField label="Low-stock level" {...form.field('minStock')} keyboardType="decimal-pad" placeholder="Optional" />
        </Beside>
        {hasOpeningStock ? (
          <>
            <TextField label="Batch number (optional)" {...form.field('batchNumber')} maxLength={60} />
            <DayField label="Expiry date (optional)" {...form.field('expiryDate')} isOptional />
            <Muted>Leave the expiry date empty for goods that don’t expire.</Muted>
          </>
        ) : null}
      </FormSection>

      <CompanyFields own={rules.company.own} value={values.own} onChange={(own) => form.set({ own })} errors={form.groupErrors('own')} disabled={locked} />
    </FormPage>
  );
}
