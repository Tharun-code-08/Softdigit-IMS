import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { unwrapData } from '@/lib/envelope';
import { num } from '@/lib/fetch-page';
import type { LabelPack } from '@/lib/labelSheet';

/** `packs`: what it also comes in, such as a box of 12. Not what holds less than one of the stock, such as a gram. */
export type ProductUnits = { stockUnit: string; packs: LabelPack[] };

type Answer = { stockUnit?: string; units?: { uomId: string; factor: number | string; uom: { code: string } }[] };

const unitKeys = { of: (productId: string) => ['product-units', productId] as const };

/** What a product is kept in, and its packs. They change seldom. */
export function useProductUnits(productId: string) {
  return useQuery({
    queryKey: unitKeys.of(productId),
    queryFn: async (): Promise<ProductUnits> => {
      const { stockUnit = '', units = [] } = unwrapData<Answer>((await api.get(`/products/${productId}/units`)).data);
      return { stockUnit, packs: units.map(({ uomId, factor, uom }) => ({ uomId, code: uom.code, factor: num(factor) })).filter(({ factor }) => factor > 1) };
    },
    enabled: !!productId,
    staleTime: 5 * 60_000,
    subscribed: useInFront(unitKeys.of(productId)),
  });
}
