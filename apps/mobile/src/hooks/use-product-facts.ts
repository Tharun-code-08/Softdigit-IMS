import { fetchProduct, productKeys, type Product } from '@/hooks/use-products';
import { queryClient } from '@/lib/query-client';

const AT_ONCE = 6;

/**
 * The products behind a form's lines (unit, serial numbers, whether an expiry date is required), for
 * lines filled from an order or kept from before. A product that cannot be read is left out: the
 * form then asks nothing extra and the server decides.
 */
export async function fetchProductFacts(ids: readonly string[]): Promise<Map<string, Product>> {
  const facts = new Map<string, Product>();
  const waiting = [...new Set(ids)];
  const next = async (): Promise<void> => {
    const id = waiting.shift();
    if (!id) return;
    try {
      facts.set(id, await queryClient.fetchQuery({ queryKey: productKeys.detail(id), queryFn: () => fetchProduct(id), staleTime: 5 * 60_000 }));
    } catch {
      // Left out.
    }
    return next();
  };
  await Promise.all(Array.from({ length: AT_ONCE }, next));
  return facts;
}
