import { StyleSheet, Text } from 'react-native';
import type { Href } from 'expo-router';
import { ChoiceField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductPicker } from '@/components/ProductPicker';
import { SaveFooter } from '@/components/SaveFooter';
import { SerialLineButton } from '@/components/SerialLineButton';
import { ShopChips } from '@/components/ShopChips';
import { Button, Card, Muted, Subtitle } from '@/components/ui';
import { useCreateForm } from '@/hooks/use-create-form';
import { postDamagedStock, useRefreshDamagedStock, type DamagedStock } from '@/hooks/use-damaged-stock';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useSerialsOn } from '@/hooks/use-serials';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { DAMAGE_REASONS, damageBody, damageProblems, emptyDamage, hasSerialNumbers, isEmptyDamage, isOtherReason, type DamageBody, type DamageForm } from '@/lib/damage-form';
import { companyToday } from '@/lib/kit/clock';
import { useIsOnline } from '@/lib/network';
import { knownStock } from '@/lib/product-record';
import { READ_ONLY_MESSAGE } from '@/lib/plan-wording';
import { parseQuantity } from '@/lib/quantity';
import { typography, colors } from '@/theme';

const REASONS = DAMAGE_REASONS.map((reason) => ({ value: reason, title: reason }));

/** Stock › Report damage: one product, how much of it and why. It is saved as a draft, to be posted from its page. */
export default function NewDamagedStockScreen() {
  const isReadOnly = useReadOnlyPlan();
  const isOnline = useIsOnline();
  const scope = useShopScope();
  const serialsOn = useSerialsOn();
  const refreshReports = useRefreshDamagedStock();

  const form = useCreateForm<DamageForm, DamageBody, DamagedStock>({
    form: 'damage-new',
    start: () => emptyDamage(scope.shopId),
    isEmpty: isEmptyDamage,
    send: postDamagedStock,
    route: (id) => `/damaged-stock/${id}` as Href,
    what: 'damage report',
    saved: (report) => (report ? `Damage report ${report.damageNumber} saved as a draft` : 'Damage report saved as a draft'),
    onSaved: refreshReports,
    names: { productId: 'product', damagedQuantity: 'quantity', serialNumbers: 'serials' },
  });
  const { values, set, locked } = form;
  const { shopId, product, quantity, serials } = values;
  useShopOfForm(scope, { current: shopId, isFresh: form.isFresh, locked: form.locked }, (id) => form.fillOver({ shopId: id }));

  // Null while it is not known, such as for a product that the phone has from the list of another shop.
  const held = product ? knownStock(product, shopId) : null;
  // The phone's figure may be old, and the server checks the stock.
  const isShort = held !== null && parseQuantity(quantity) > held;

  function save() {
    const body = damageBody(values, { today: companyToday(), serialsOn });
    const wrong = damageProblems(values, serialsOn);
    if (!body) return form.mark(wrong);
    void form.submit(body, wrong);
  }
  const reason = isReadOnly ? READ_ONLY_MESSAGE : isOnline ? null : 'You’re offline. The report is kept on this phone until you’re connected.';

  return (
    <PermissionGate permission="damage:create">
      <FormPage form={form} hidesKeyboard foot={<SaveFooter {...form.foot} label="Save draft" onSave={save} reason={reason} />}>
        {scope.shops.length > 1 || form.field('shopId').error ? (
          <MarkedGroup error={form.field('shopId').error}>
            <Subtitle>Shop</Subtitle>
            <ShopChips shops={scope.shops} value={shopId} onChange={(id) => (id === shopId ? undefined : set({ shopId: id, product: null, serials: [] }))} disabled={locked} />
          </MarkedGroup>
        ) : null}

        <MarkedGroup error={form.field('product').error}>
          <Subtitle>Product</Subtitle>
          {product ? (
            <Card>
              <Text style={styles.name}>{product.description}</Text>
              <Muted>{held === null ? product.productCode : `${product.productCode} · In stock: ${held} ${product.uom}`}</Muted>
              {locked ? null : <Button label="Change product" variant="secondary" size="sm" onPress={() => set({ product: null, serials: [] })} />}
            </Card>
          ) : locked ? null : <ProductPicker shopId={shopId || undefined} onPick={(picked) => set({ product: picked, serials: [] })} />}
        </MarkedGroup>

        <TextField label={`Damaged quantity${product ? ` (${product.uom})` : ''}`} keyboardType="decimal-pad" {...form.field('quantity')} hint={isShort && product ? `This phone shows only ${held} ${product.uom} in stock here.` : undefined} />
        {product && hasSerialNumbers(values, serialsOn) ? (
          <MarkedGroup error={form.field('serials').error}>
            <SerialLineButton label={product.productCode} quantity={quantity} mode="out" productId={product.id} shopId={shopId || undefined} value={serials} onChange={form.field('serials').onChange} disabled={locked} />
          </MarkedGroup>
        ) : null}

        <ChoiceField label="Reason" {...form.field('reason')} choices={REASONS} />
        {isOtherReason(values.reason) ? <TextField label="What happened?" {...form.field('otherReason')} /> : null}
        <TextField label="Remarks (optional)" multiline {...form.field('remarks')} />
      </FormPage>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
});
