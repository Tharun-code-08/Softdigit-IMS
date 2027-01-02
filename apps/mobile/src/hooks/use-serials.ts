import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { unwrapData } from '@/lib/envelope';
import { LONGEST_SERIAL, MOST_ASKED, MOST_SERIALS, withSerial, type SerialHistory, type SerialUnit } from '@/lib/serial-units';

/** Whether serial numbers are switched on here (the serials module, plan and config). */
export function useSerialsOn(): boolean {
  return useMobileConfig().data?.modules?.serials?.usable === true;
}

/** The serials of a product in stock at a shop (GET serial-numbers), for picking what goes out. */
export function useSerialsInStock(productId: string | undefined, shopId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['serial-numbers', 'in-stock', productId, shopId],
    queryFn: async () => {
      const rows = unwrapData<{ serial: string }[] | { data?: { serial: string }[] }>(
        (await api.get('/serial-numbers', { params: { status: 'IN_STOCK', product_id: productId, shop_id: shopId, take: 500 } })).data,
      );
      const list = Array.isArray(rows) ? rows : (rows.data ?? []);
      return list.map((r) => r.serial);
    },
    enabled: enabled && !!productId && !!shopId,
    staleTime: 15_000,
  });
}

const serialKeys = {
  list: (filters: Record<string, unknown>) => ['serial-numbers', 'list', filters] as const,
  one: (id: string) => ['serial-numbers', 'one', id] as const,
};
const readSerials = async (params: { q?: string; status?: string }, take = MOST_SERIALS): Promise<SerialUnit[]> => unwrapData<SerialUnit[]>((await api.get('/serial-numbers', { params: { ...params, take } })).data) ?? [];

/** The units with a serial number in every shop that the person may see, those that changed last first. The server has no pages for them, so no more than `MOST_SERIALS` come. */
export function useSerialList({ search, status }: { search?: string; status?: string }) {
  const params = { q: search || undefined, status: status || undefined };
  return useQuery({ queryKey: serialKeys.list(params), queryFn: () => readSerials(params), subscribed: useInFront(serialKeys.list(params)) });
}

/** One unit with its history. */
export function useSerialUnit(id: string) {
  return useQuery({
    queryKey: serialKeys.one(id),
    queryFn: async () => unwrapData<SerialHistory>((await api.get(`/serial-numbers/${id}`)).data),
    enabled: !!id,
    subscribed: useInFront(serialKeys.one(id)),
  });
}

/** The units that have this very number: of a code that was scanned. `isCut`: a short number is part of so many others that not all of them came, so one can be missing. */
export async function findSerial(code: string): Promise<{ units: SerialUnit[]; isCut: boolean }> {
  if (code.trim() === '' || code.length > LONGEST_SERIAL) return { units: [], isCut: false };
  const found = await readSerials({ q: code }, MOST_ASKED);
  return { units: withSerial(found, code), isCut: found.length >= MOST_ASKED };
}
