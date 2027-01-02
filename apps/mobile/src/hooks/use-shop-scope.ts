import { useCallback, useEffect, useMemo, useRef } from 'react';
import { showToast } from '@/components/Toast';
import { useShops } from '@/hooks/use-shops';
import { allowedShops, askedShop, choiceAfter, chosenWords, EVERY_SHOP, figuresShop, looksAcross, shopForForm, soleShop, workingShop } from '@/lib/working-shop';
import { moveToShop } from '@/lib/working-shop-move';
import { useAuthStore, type ShopRow } from '@/store/authStore';
import { choiceOf, useWorkingShopStore } from '@/store/workingShopStore';

export type ShopScope = {
  /** The shops this person may act in: what a form offers, also for both ends of a transfer. Every shop of the company, such as for the name on an old record, comes from `useShops`. */
  shops: ShopRow[];
  /** What a new document starts with. '' when they have to choose. Never written over a form that somebody has begun (`useShopOfForm`). */
  shopId: string;
  /** The `shop_id` of a list, '' for every shop they may see. A list takes it from `useListShop`. */
  listShopId: string;
  /** Lists show every shop they may see. */
  across: boolean;
  /** The shop that the figures of Home are about, '' for every shop: it can be one while the lists show all of them. */
  figuresShopId: string;
  /** The only shop there is for them, which a form then has in any case (`useSoleShop`), or ''. */
  sole: string;
  /** There are several to choose from, and it is known that all of them are theirs: a session of an earlier version does not say so. */
  canChoose: boolean;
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
  const across = looksAcross(user, choice, shops);
  const now = across ? EVERY_SHOP : shopId;
  const canChoose = user?.shops !== undefined && shops.length > 1;
  const choose = useCallback((picked: string) => {
    if (!user || !canChoose || picked === now) return;
    const next = choiceAfter(picked, shopId, shops);
    moveToShop(user, next);
    showToast(chosenWords(next));
  }, [user, canChoose, now, shopId, shops]);
  return { shops, shopId, listShopId: across ? '' : shopId, across, figuresShopId: figuresShop(user, choice, shops), sole: soleShop(shops), canChoose, choose };
}

export type ListShop = {
  /** For the `shop_id` of the list, '' for every shop. */
  shopId: string;
  /** The name of the one shop it shows, for a page whose bar on top does not say it. Nothing where there is only one shop. */
  shown: string | undefined;
  /** What a row says about its shop, which is nothing while they are all of the same one. `name`: where the row knows it itself. */
  nameOf: (shopId: string | null | undefined, name?: string | null) => string | undefined;
};

/**
 * The shop of a list. `isTaken` false: an older server knows no shop in this list and sends those of every shop, so each row names its own.
 * `asked`: the shop that the address of the page names, which can be another one than that of the lists.
 */
export function useListShop(isTaken = true, asked?: string): ListShop {
  const { shops, listShopId } = useShopScope();
  const shopId = isTaken ? askedShop(asked, shops, listShopId) : '';
  const named = (id: string | null | undefined) => shops.find((shop) => shop.id === id)?.shopName;
  return {
    shopId,
    shown: shops.length > 1 && shopId ? named(shopId) : undefined,
    nameOf: (id, name) => (shops.length > 1 && !shopId ? (name || named(id)) : undefined),
  };
}

/**
 * Keeps the shop of a form that makes something new right, by `shopForForm` of lib/working-shop: a form that somebody has begun keeps its own. `put`
 * sets it: `(id) => form.fillOver({ shopId: id })`. `isGiven`: something in the form brings its shop along, such as the customer.
 */
export function useShopOfForm({ shops, shopId: working }: Pick<ShopScope, 'shops' | 'shopId'>, { current, isFresh, locked, isGiven = false }: { current: string; isFresh: boolean; locked: boolean; isGiven?: boolean }, put: (shopId: string) => void): void {
  const before = useRef(working);
  const latest = useRef(put);
  latest.current = put;
  useEffect(() => {
    const next = shopForForm({ shops, working, before: before.current, current, isFresh, isFixed: locked || isGiven });
    // While something is in it, it does not go along: once it is empty again, it catches up.
    if (isFresh) before.current = working;
    if (next !== null) latest.current(next);
  }, [shops, working, current, isFresh, locked, isGiven]);
}
