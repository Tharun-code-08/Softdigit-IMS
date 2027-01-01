import { HrChoiceField, HrDateField, HrTextField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrText } from '@/components/hr/HrParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { SHOP_WORDS } from '@/lib/hr/roster-words';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import type { HrShop } from '@/lib/hr/shop-types';
import { NO_LOCATION_CHOICES, OUTSIDE_CHOICES, saveRulesRequest, shopRulesProblems, startRules, withCoordinate, type ShopRulesForm } from '@/lib/hr/shop-rules-form';

/** This app never asks the phone where it is, so the place comes from a map. */
const FROM_A_MAP = 'Find the shop in a map app and copy its two numbers, such as 13.0827, 80.2707. Paste them into either field, and both are filled in.';

/** Where a shop is, what happens with a check-in that is not there, and since when it has attendance. The website's roster/ShopRulesDrawer. */
export function HrShopRulesSheet({ shop, sender, onClose }: { shop: HrShop; sender: HrSender; onClose: () => void }) {
  const form = useHrForm<ShopRulesForm>({ start: startRules(shop), isTakenOnce: true });
  const coordinate = (name: 'latitude' | 'longitude') => ({ ...form.field(name), onChange: (text: string) => form.set(withCoordinate(form.values, name, text)) });

  async function save() {
    const done = await form.submit(shopRulesProblems(form.values), async () => {
      if (!(await sender.send([shop.id], saveRulesRequest(shop, form.values)))) return STILL_SENDING;
    });
    if (!done) return;
    showToast('Rules saved');
    onClose();
  }

  return (
    <HrFormSheet title={shop.name} subtitle="Check-in rules" form={form} label="Save rules" onSave={() => void save()} onClose={onClose}>
      <HrText tone="strong">{SHOP_WORDS.where}</HrText>
      <HrSheetText>{FROM_A_MAP}</HrSheetText>
      <HrTextField label="Latitude" keyboardType="numeric" autoCorrect={false} {...coordinate('latitude')} />
      <HrTextField label="Longitude" keyboardType="numeric" autoCorrect={false} {...coordinate('longitude')} />
      <HrTextField label="Radius" keyboardType="number-pad" hint={SHOP_WORDS.radius} {...form.field('radius')} />
      <HrChoiceField label={SHOP_WORDS.outside} choices={OUTSIDE_CHOICES} {...form.field('outside')} />
      <HrChoiceField label={SHOP_WORDS.noLocation} choices={NO_LOCATION_CHOICES} {...form.field('noLocation')} />
      <HrDateField label={SHOP_WORDS.firstDay} isOptional hint={SHOP_WORDS.noFirstDay} {...form.field('attendanceFrom')} />
    </HrFormSheet>
  );
}
