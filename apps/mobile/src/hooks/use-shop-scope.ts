import { useCallback, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useShops } from '@/hooks/use-shops';
import { allowedShops, choiceAfter, looksAcross, soleShop, workingShop } from '@/lib/working-shop';
import { keepWorkingShop } from '@/lib/working-shop-storage';
import { useAuthStore, type ShopRow } from '@/store/authStore';
import { choiceOf, useWorkingShopStore } from '@/store/workingShopStore';

export type ShopScope = {
  /** The shops this person may act in: what a form offers, also for both ends of a transfer. Every shop of the company, such as for the name on an old record, comes from `useShops`. */
  shops: ShopRow[];
  /** What a new document starts with. '' when they have to choose. Never written over a form that somebody has begun. */
  shopId: string;
  /** The `shop_id` of a list, '' for every shop they may see. */
  listShopId: string;
  /** Lists show every shop they may see. */
  across: boolean;
  /** The only shop there is for them, which a form then has in any case (`useSoleShop`), or ''. */
  sole: string;
  /** Changes the shop they work in: the id of one of `shops`, or 'ALL' to look at all of them. Everything is read anew. */
  choose: (picked: string) => void;
};

/** Which shops a page is about (rules in lib/working-shop). */
export function useShopScope(): ShopScope {
  const user = useAuthStore((state) => state.user);
  const choice = useWorkingShopStore((state) => choiceOf(state, user));
  // A session of an earlier version of the app does not name their shops.
  const { data: listed } = useShops({ enabled: user !== null && user.shops === undefined });
  const shops = useMemo(() => allowedShops(user, listed), [user, listed]);
  const shopId = workingShop(user, choice, shops);
  const across = looksAcross(user, choice);
  const queryClient = useQueryClient();
  const choose = useCallback((picked: string) => {
    if (!user) return;
    void keepWorkingShop(user, choiceAfter(picked, shopId));
    void queryClient.invalidateQueries();
  }, [user, shopId, queryClient]);
  return { shops, shopId, listShopId: across ? '' : shopId, across, sole: soleShop(shops), choose };
}
