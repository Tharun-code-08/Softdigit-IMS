import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check } from '@/components/ui/icons';
import { writeWorkingShop } from '@/lib/working-shop';
import { useAuthStore } from '@/store/authStore';

/**
 * "Working shop" in the account menu (B6.1b), shown to people who may act in two or more shops.
 * The chosen shop is what forms and lists default to; it is a filter, not a permission.
 */
export function ShopSwitcher() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const queryClient = useQueryClient();
  const shops = user?.shops ?? [];
  if (!user || shops.length < 2) return null;

  const choose = (shopId: string) => {
    // Back to the home shop clears the choice; any other is kept for next time.
    writeWorkingShop(user.id, user.companyId, shopId === user.homeShopId ? null : shopId);
    setUser({ ...user, shopId: user.homeShopId ?? user.shopId });
    void queryClient.invalidateQueries();
    toast.success(`Working in ${shops.find((s) => s.id === shopId)?.shopName ?? 'the shop'}`);
  };

  return (
    <div className="border-b border-border py-2 dark:border-slate-700" role="group" aria-label="Working shop">
      <div className="px-4 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Working shop</div>
      {shops.map((shop) => {
        const active = shop.id === user.shopId;
        return (
          <button
            key={shop.id}
            type="button"
            disabled={active}
            aria-current={active ? 'true' : undefined}
            onClick={() => choose(shop.id)}
            className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-foreground hover:bg-muted disabled:cursor-default disabled:hover:bg-transparent dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <span className="flex h-4 w-4 items-center justify-center">{active && <Check className="h-4 w-4 text-primary" />}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate">{shop.shopName}</span>
              <span className="block text-xs text-muted-foreground">{shop.shopNumber}{shop.id === user.homeShopId ? ' · home' : ''}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
