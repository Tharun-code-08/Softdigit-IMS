import { useHrShops } from '@/hooks/use-hr-setup';
import { NO_SHOP } from '@/hooks/use-roster';
import { SelectField } from '../ui/fields';

export const ALL_SHOPS = 'all';

/** What the server is asked for: nothing means every shop. */
export const shopIdOf = (shop: string) => (shop === ALL_SHOPS ? undefined : shop);

/** The page says so itself when `shops` did not load. */
export function ShopField({ shops, value, onChange }: { shops: ReturnType<typeof useHrShops>; value: string; onChange: (shop: string | null) => void }) {
  return (
    <SelectField
      label="Shop"
      hideLabel
      placeholder="Choose a shop"
      value={value}
      onChange={(next) => onChange(next === ALL_SHOPS ? null : next)}
      options={[{ value: ALL_SHOPS, label: 'All shops' }, ...(shops.data ?? []).map(({ id, name }) => ({ value: id, label: name })), { value: NO_SHOP, label: 'No shop' }]}
      className="w-[220px]"
    />
  );
}
