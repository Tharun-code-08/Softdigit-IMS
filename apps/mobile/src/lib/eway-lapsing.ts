/** The e-way bills that end within a day, or have ended and were not closed: one line for the Home. Pure, tested in eway-lapsing.test.ts; hooks/use-eway-lapsing reads them. */
import type { LapsingAnswer } from '@/contracts/eway-bill';
import { ewayRoute } from '@/lib/eway-bill';

/** `bills`: at most five of each, those that end first. An older server does not name their shop. */
export type Lapsing = { soon: number; over: number; bills: { id: string; shopId?: string }[] };

export function toLapsing({ ewayBills }: LapsingAnswer): Lapsing {
  return { soon: ewayBills?.expiringIn24h ?? 0, over: ewayBills?.lapsed ?? 0, bills: [...(ewayBills?.expiring ?? []), ...(ewayBills?.lapsedList ?? [])] };
}

const many = (count: number) => `${count} e-way bill${count === 1 ? '' : 's'}`;
/** "2 e-way bills end within a day, and 1 is over". The server counts the next 24 hours, which are not today alone. Null: there is nothing to do. */
export function lapsingText({ soon, over }: Lapsing): string | null {
  const ends = soon > 0 ? `${many(soon)} ${soon === 1 ? 'ends' : 'end'} within a day` : null;
  if (over <= 0) return ends;
  const isOver = over === 1 ? 'is over' : 'are over';
  return ends ? `${ends}, and ${over} ${isOver}` : `${many(over)} ${isOver}`;
}

export const EWAY_LIST = '/eway-bills?status=GENERATED';
/** The only one opens by itself, several in their list. `listShopId`: the shop that the list shows, or null for every shop. When none of them stands there, the first one opens. */
export function lapsingRoute({ soon, over, bills }: Lapsing, listShopId: string | null): string {
  const [first] = bills;
  if (!first?.shopId) return EWAY_LIST;
  const isInList = listShopId === null || bills.some(({ shopId }) => shopId === listShopId);
  return soon + over === 1 || !isInList ? ewayRoute(first) : EWAY_LIST;
}
