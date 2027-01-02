import type { Href } from 'expo-router';
import { DamageFields } from '@/components/forms/DamageFields';
import { MarkedGroup } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { PermissionGate } from '@/components/PermissionGate';
import { SaveFooter } from '@/components/SaveFooter';
import { ShopChips } from '@/components/ShopChips';
import { Subtitle } from '@/components/ui';
import { useCreateForm } from '@/hooks/use-create-form';
import { postDamagedStock, useRefreshDamagedStock, type DamagedStock } from '@/hooks/use-damaged-stock';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useSerialsOn } from '@/hooks/use-serials';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { damageBody, damageProblems, emptyDamage, isEmptyDamage, type DamageBody, type DamageForm } from '@/lib/damage-form';
import { companyToday } from '@/lib/kit/clock';
import { useIsOnline } from '@/lib/network';
import { READ_ONLY_MESSAGE } from '@/lib/plan-wording';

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
  const { values, set, locked, field } = form;
  const { shopId } = values;
  useShopOfForm(scope, { current: shopId, isFresh: form.isFresh, locked: form.locked }, (id) => form.fillOver({ shopId: id }));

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
        {scope.shops.length > 1 || field('shopId').error ? (
          <MarkedGroup error={field('shopId').error}>
            <Subtitle>Shop</Subtitle>
            <ShopChips shops={scope.shops} value={shopId} onChange={(id) => (id === shopId ? undefined : set({ shopId: id, product: null, serials: [] }))} disabled={locked} />
          </MarkedGroup>
        ) : null}
        <DamageFields
          shopId={shopId}
          product={field('product')}
          quantity={field('quantity')}
          serials={field('serials')}
          reason={field('reason')}
          otherReason={field('otherReason')}
          remarks={field('remarks')}
          locked={locked}
          onGoods={(goods) => set(goods)}
        />
      </FormPage>
    </PermissionGate>
  );
}
