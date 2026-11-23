import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { useShops } from '@/hooks/use-shops';
import { apiData } from '@/lib/api-data';
import { getApiErrorMessage } from '@/lib/api-error';

/**
 * Settings → Users → edit: the other shops a shop-scoped person may work in (B6.1b), each with an
 * optional role there that can only narrow what their own role allows (B6.1a-2).
 */

export const SHOP_ROLE_OPTIONS = [
  { value: '', label: 'Same as their role' },
  { value: 'VIEWER', label: 'Viewer (look only)' },
  { value: 'SALES', label: 'Sales' },
  { value: 'WAREHOUSE_STAFF', label: 'Warehouse staff' },
  { value: 'EMPLOYEE', label: 'Employee' },
  { value: 'SHOP_USER', label: 'Shop user' },
] as const;

type ShopAccess = {
  userId: string;
  role: string;
  homeShopId: string | null;
  shopScoped: boolean;
  grants: { shopId: string; shopNumber: string; shopName: string; role: string | null }[];
};

const selectClass =
  'h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/40';

export function UserShopAccessCard({ userId }: { userId: string }) {
  const queryClient = useQueryClient();
  const access = useQuery({
    queryKey: ['users', userId, 'shop-access'],
    queryFn: async () => apiData<ShopAccess>(await api.get(`/users/${userId}/shop-access`)),
    retry: false,
  });
  const shops = useShops();
  // shopId -> role ('' = same as their role); absent = not granted.
  const [chosen, setChosen] = useState<Record<string, string>>({});
  useEffect(() => {
    if (access.data) setChosen(Object.fromEntries(access.data.grants.map((g) => [g.shopId, g.role ?? ''])));
  }, [access.data]);

  const save = useMutation({
    mutationFn: async () =>
      apiData<ShopAccess>(
        await api.put(`/users/${userId}/shop-access`, { grants: Object.entries(chosen).map(([shopId, role]) => ({ shopId, role: role || null })) }),
      ),
    onSuccess: (data) => {
      queryClient.setQueryData(['users', userId, 'shop-access'], data);
      toast.success('Shop access saved. It applies from their next request.');
    },
    onError: (error) => toast.error(getApiErrorMessage(error, 'Could not save shop access')),
  });

  const data = access.data;
  if (!data || !data.shopScoped) return null;
  const others = (shops.data ?? []).filter((s) => s.isActive && s.id !== data.homeShopId);
  if (others.length === 0) return null;

  return (
    <section aria-label="Other shops" className="mt-4 space-y-3 rounded-lg border p-4">
      <div>
        <h3 className="text-sm font-semibold">Other shops</h3>
        <p className="text-xs text-muted-foreground">
          They always work in their home shop. Tick the other shops they may work in; a role there can only limit what their own role allows.
        </p>
      </div>
      <ul className="space-y-2" aria-label="Shops they may work in">
        {others.map((shop) => {
          const granted = shop.id in chosen;
          return (
            <li key={shop.id} className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={granted}
                  onChange={(e) =>
                    setChosen((prev) => {
                      const next = { ...prev };
                      if (e.target.checked) next[shop.id] = '';
                      else delete next[shop.id];
                      return next;
                    })
                  }
                />
                <span>{shop.shopName}</span>
                <span className="text-xs text-muted-foreground">{shop.shopNumber}</span>
              </label>
              {granted ? (
                <select
                  aria-label={`Role in ${shop.shopName}`}
                  className={selectClass}
                  value={chosen[shop.id]}
                  onChange={(e) => setChosen((prev) => ({ ...prev, [shop.id]: e.target.value }))}
                >
                  {SHOP_ROLE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              ) : null}
            </li>
          );
        })}
      </ul>
      <div className="flex justify-end">
        <Button type="button" size="sm" variant="outline" onClick={() => save.mutate()} disabled={save.isPending}>
          {save.isPending ? 'Saving…' : 'Save shop access'}
        </Button>
      </div>
    </section>
  );
}
