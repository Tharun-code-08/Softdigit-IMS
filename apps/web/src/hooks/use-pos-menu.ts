import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { getApiErrorMessage } from '@/lib/api-error';
import { localMenu, type MenuItem, type MenuPlace } from '@/lib/canteen-menu';

/** A branch's canteen menu as the server keeps it (`/pos/menu/:shopId`). */
type SharedMenu = { items: MenuItem[]; version: number };
/** A change to the menu as a step, so it can be made again on a newer menu; 'share' saves the menu as it is. */
export type MenuChange = ((items: MenuItem[]) => MenuItem[]) | 'share';

const changedElsewhere = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status === 409;

/**
 * The branch's menu, the same on all its computers. Until someone saves one, `shared` is false and the items are this
 * computer's own; nothing is saved by only opening the till. `paused`: no refresh while prices are being typed.
 */
export function usePosMenu(place: MenuPlace, paused: boolean) {
  const qc = useQueryClient();
  const [failures, setFailures] = useState(0);
  const { companyId, shopId } = place;
  const key = ['pos-menu', companyId, shopId];
  const url = `/pos/menu/${shopId}`;
  const load = async () => apiData<SharedMenu | null>(await api.get(url));

  const query = useQuery({
    queryKey: key,
    queryFn: load,
    staleTime: 10_000,
    // With no connection, say so at once instead of waiting for one.
    networkMode: 'always',
    // A till stays open all day: this is how it learns of a price changed on another computer.
    refetchInterval: paused ? false : 30_000,
    refetchOnWindowFocus: !paused,
  });

  /** A refresh that was already on its way must not put the older menu back. */
  const keep = async (menu: SharedMenu) => {
    await qc.cancelQueries({ queryKey: key });
    qc.setQueryData(key, menu);
    return menu;
  };
  const save = async (items: MenuItem[], expectedVersion: number) => {
    const body = { items: items.map(({ id, name, portion, price }) => ({ id, name, portion, price })), expectedVersion };
    return keep(apiData<SharedMenu>(await api.put(url, body)));
  };

  const change = useMutation({
    // One at a time, each on the menu the one before it left.
    scope: { id: `pos-menu:${shopId}` },
    networkMode: 'always',
    mutationFn: async (step: MenuChange) => {
      const known = qc.getQueryData<SharedMenu | null>(key) ?? null;
      const items = known?.items ?? localMenu(place);
      try {
        return await save(step === 'share' ? items : step(items), known?.version ?? 0);
      } catch (error) {
        if (!changedElsewhere(error)) throw error;
        // Another computer saved first: take its menu, and make this one change on it.
        const latest = await load();
        if (!latest) throw error;
        await keep(latest);
        if (!known) toast.info('Another computer already shared a menu for this branch. This is that menu.');
        return step === 'share' ? latest : await save(step(latest.items), latest.version);
      }
    },
    onError: (error) => {
      setFailures((n) => n + 1);
      toast.error(getApiErrorMessage(error, 'The menu was not saved. Try again.'));
    },
  });

  return {
    /** Undefined until the server has answered: prices are never shown from a guess. */
    items: query.data === undefined ? undefined : (query.data?.items ?? localMenu(place)),
    shared: Boolean(query.data),
    failed: query.isError && query.data === undefined,
    refresh: () => void query.refetch(),
    /** Goes up when a save fails, so the price boxes can show the saved prices again. */
    failures,
    change,
  };
}
