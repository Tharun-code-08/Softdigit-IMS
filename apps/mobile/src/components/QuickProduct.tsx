import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { CompanyFields } from '@/components/CompanyFields';
import { MarkedGroup, TextField } from '@/components/kit/Fields';
import { FormSheet } from '@/components/kit/FormSheet';
import { Sheet, SheetText } from '@/components/kit/Sheet';
import { ProductFields } from '@/components/ProductFields';
import { ProductPhotoField } from '@/components/ProductPhotoField';
import { SaveFooter } from '@/components/SaveFooter';
import { SelectField } from '@/components/SelectField';
import { ShopChips } from '@/components/ShopChips';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { linkBarcode } from '@/hooks/use-barcodes';
import { useUnits } from '@/hooks/use-catalogue';
import { useCreateForm } from '@/hooks/use-create-form';
import { sendProductPhoto } from '@/hooks/use-product-photo';
import { useProductRules } from '@/hooks/use-product-rules';
import { fetchProduct, postProduct, refreshProducts, type Product } from '@/hooks/use-products';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useSoleShop } from '@/hooks/use-shops';
import type { LocalPhoto } from '@/lib/chat-photos';
import { useIsOnline } from '@/lib/network';
import { codeFromBarcode, emptyProduct, PRODUCT_NAMES, productBody, productProblems, restoredProduct, sentProduct, shownProduct, unitChoices, type EarlierQuickBody, type ProductBody, type ProductForm } from '@/lib/product-form';
import { asksForCost, asksForStock, quickProductForm, type ScannedOn } from '@/lib/unknown-code';
import { useProductExtrasStore } from '@/store/productExtrasStore';
import { spacing } from '@/theme';

/**
 * A new product for a code that was scanned: what it needs most, and the rest after a tap. It is saved once, and then gets the
 * code. When that fails the product stays, and its page offers the code again.
 */
export function QuickProduct({ code, shopId, where, onAdded, onBack, onClose }: {
  /** As the server reads it. */
  code: string;
  /** The shop of the document, or '' where the person has to choose one. */
  shopId: string;
  /** The screen that has scanned it. */
  where: ScannedOn;
  onAdded: (product: Product) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const scope = useShopScope();
  const isOnline = useIsOnline();
  const rules = useProductRules();
  const units = useUnits();
  const setCode = useProductExtrasStore((state) => state.setCode);
  const [photo, setPhoto] = useState<LocalPhoto | null>(null);
  const [showsAll, setShowsAll] = useState(false);
  /** It is saved, and the code is on its way. */
  const [isLinking, setLinking] = useState(false);

  async function finish(id: string, saved: Product | null): Promise<void> {
    setLinking(true);
    if (photo) void sendProductPhoto(id, photo);
    const product = saved ?? (await fetchProduct(id).catch(() => null));
    // A scan finds a product by its own code too.
    if (product?.productCode !== code) {
      const end = await linkBarcode(id, code);
      if (end.end !== 'linked') {
        setCode(id, { code, problem: end.message });
        showToast(`The product is saved, but the code ${code} is not linked. Open the product to link it.`, 'error', 5000);
      }
    }
    void refreshProducts();
    if (product) return onAdded(product);
    showToast('The product is saved. Scan the code again, or find it by name.', 'info', 4000);
    onClose();
  }

  const form = useCreateForm<ProductForm, ProductBody | EarlierQuickBody, Product>({
    form: quickProductForm(code),
    keepsDraft: false,
    // A server that makes no code gets the scanned one, as a product needs one.
    start: () => ({ ...emptyProduct(shopId || scope.shopId), code: rules.makesCode ? '' : codeFromBarcode(code) }),
    restore: restoredProduct,
    shownFrom: shownProduct,
    send: (body, key) => postProduct(sentProduct(body), key),
    what: 'product',
    saved: (product) => (product ? `${product.productCode} added` : 'Product added'),
    onSaved: finish,
    names: PRODUCT_NAMES,
    groups: ['own'],
    company: rules.company,
  });
  const { values, locked } = form;
  useSoleShop(shopId ? [] : scope.shops, values.shopId, (only) => form.fillOver({ shopId: only }));

  if (isLinking) {
    return <Sheet title="New product" subtitle={code} busy onClose={onClose} footer={null}><SheetText tone="info">The product is saved. Linking the barcode…</SheetText></Sheet>;
  }

  async function startOver() {
    setPhoto(null);
    await form.startOver();
  }
  const save = () => form.submit(productBody(values, rules), productProblems(values, rules));
  const showsCode = showsAll || form.field('code').error !== undefined || form.field('unit').error !== undefined;
  const showsShop = (!shopId && scope.shops.length > 1) || form.field('shopId').error !== undefined;
  const showsStock = asksForStock(where) || form.field('openingStock').error !== undefined;

  return (
    <FormSheet
      title="New product"
      subtitle={`Barcode ${code}`}
      form={form}
      onClose={onClose}
      foot={
        <View style={styles.foot}>
          <SaveFooter {...form.foot} onStartOver={startOver} label="Add product" onSave={() => void save()} reason={isOnline ? null : 'You’re offline. This works only while connected.'} />
          <Button label="Back" variant="ghost" onPress={() => void form.close(onBack)} disabled={form.sending} />
        </View>
      }
    >
      {showsShop ? (
        <MarkedGroup error={form.field('shopId').error}>
          <ShopChips shops={scope.shops} value={values.shopId} onChange={form.field('shopId').onChange} disabled={locked} />
        </MarkedGroup>
      ) : null}
      <ProductFields
        values={values}
        onChange={form.set}
        errorOf={(name) => form.field(name).error}
        disabled={locked}
        rules={rules}
        isNew
        isShort={!showsAll}
        asksCost={asksForCost(where)}
        afterName={
          showsCode ? (
            <>
              <TextField label="Code" {...form.field('code')} autoCapitalize="characters" maxLength={40} placeholder={rules.makesCode ? 'The next code' : undefined} hint={rules.makesCode ? 'Leave it empty to get the next code.' : 'It must be new in your company.'} />
              <SelectField label="Unit" required {...form.field('unit')} options={unitChoices(units, values.unit)} />
            </>
          ) : null
        }
      />
      {showsStock ? <TextField label={`Stock in the shop now (${values.unit})`} {...form.field('openingStock')} keyboardType="decimal-pad" /> : null}
      <CompanyFields own={rules.company.own} value={values.own} onChange={(own) => form.set({ own })} errors={form.groupErrors('own')} disabled={locked} />
      <ProductPhotoField photo={photo} onChange={setPhoto} disabled={locked} />
      {showsAll ? null : <Button label="More" icon="chevron-down" variant="ghost" size="sm" onPress={() => setShowsAll(true)} />}
    </FormSheet>
  );
}

const styles = StyleSheet.create({ foot: { gap: spacing.xs } });
