/** Reading a stock count, for its pages and for whoever sends the numbers that were counted without a signal. */
import { api } from '@/api/client';
import { countSheets } from '@/lib/count-store';
import { unwrapData } from '@/lib/envelope';
import { inShop } from '@/lib/in-shop';
import { hasAnyPermission } from '@/lib/permissions';
import { toStocktake, type Stocktake } from '@/lib/stock-count';
import { useAuthStore } from '@/store/authStore';

/** While it goes on, whoever may count has it on the phone too, for when there is no signal. */
const isToKeep = ({ status, approvalAssigneeId }: Stocktake): boolean => {
  const { user } = useAuthStore.getState();
  return (status === 'COUNTING' || status === 'REJECTED') && approvalAssigneeId !== user?.id && hasAnyPermission(user, 'shop:write', 'stock_count:write');
};

const clocks = new Map<string, number>();
/** By how many milliseconds the clock of the server is ahead of that of this phone, as the last reading of a count has said. */
export const aheadOf = (id: string): number | undefined => clocks.get(id);

/** The count with its lines as it is now, and by how many milliseconds the clock of the server is ahead of that of this phone. `shopId`: where it is, when it is read from outside of its page. */
export async function readCountAndClock(id: string, shopId?: string): Promise<{ count: Stocktake; ahead: number }> {
  const reading = countSheets.begin(id);
  const { data, headers } = await api.get(`/stocktakes/${id}`, shopId ? { headers: inShop(shopId) } : undefined);
  const count = toStocktake(unwrapData<Record<string, unknown>>(data));
  void (isToKeep(count) ? countSheets.put(count, reading) : countSheets.drop(id));
  const serverNow = Date.parse(String((headers as Record<string, unknown> | undefined)?.date ?? ''));
  const ahead = Number.isNaN(serverNow) ? 0 : serverNow - Date.now();
  clocks.set(id, ahead);
  return { count, ahead };
}

/** The system quantity comes back hidden while the person is counting. */
export const readStocktake = async (id: string): Promise<Stocktake> => (await readCountAndClock(id)).count;
