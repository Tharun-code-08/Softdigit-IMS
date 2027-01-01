import { SelectSheet } from '@/components/SelectSheet';
import { useShopScope } from '@/hooks/use-shop-scope';
import { ALL_SHOPS } from '@/lib/context-line';
import { EVERY_SHOP, homeShop } from '@/lib/working-shop';
import { useAuthStore } from '@/store/authStore';

/** "Working shop", in the words of the website: the one that lists show and new documents start with, or all of them to look at. */
export function WorkingShopSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const user = useAuthStore((s) => s.user);
  const { shops, shopId, across, choose } = useShopScope();
  const home = homeShop(user, shops);
  const now = shops.find(({ id }) => id === shopId)?.shopName;
  return (
    <SelectSheet
      visible={visible}
      title="Working shop"
      value={across ? EVERY_SHOP : shopId}
      options={[
        { value: EVERY_SHOP, label: ALL_SHOPS, description: now ? `Lists show every shop. New documents go to ${now}.` : 'Lists show every shop. A new document asks for its shop.' },
        ...shops.map(({ id, shopName, shopNumber }) => ({ value: id, label: shopName, description: id === home ? `${shopNumber} · home` : shopNumber })),
      ]}
      onSelect={choose}
      onClose={onClose}
    />
  );
}
