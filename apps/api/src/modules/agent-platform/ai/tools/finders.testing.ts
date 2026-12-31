import type { PartyFinderService } from './party-finder.service';
import { pickCustomer, pickSupplier } from './party-finder.service';
import { ProductFinder, type FoundProduct, type ProductFinderService } from './product-finder.service';

/** The real matching over the rows a test's `products.list` returns, for the tools' unit tests. A row is kept in every store unless it says where. */
export function finderOver(products: { list: (...args: never[]) => Promise<unknown> }): ProductFinderService {
  return {
    open: async (_user: unknown, options: { shopId?: string; retiredToo?: boolean } = {}) => {
      const rows = ((await (products.list as () => Promise<{ data: Array<Partial<FoundProduct> & { id: string }> }>)()).data ?? []).map((r) => ({
        category: '', uom: '', purchasePrice: null, sellingPrice: null, isActive: true, productCode: '', description: '', plants: options.shopId ? [{ shopId: options.shopId }] : [], ...r,
      }));
      return new ProductFinder(rows, [], options.shopId, new Map(), options.retiredToo ?? false);
    },
  } as unknown as ProductFinderService;
}

type Listed = { list: (...args: never[]) => Promise<unknown> };
const rowsOf = async (service?: Listed) => (service ? ((await (service.list as () => Promise<{ data?: unknown[] }>)()).data ?? []) : []) as never[];

/** The same for customers and suppliers. */
export function partiesOver(services: { customers?: Listed; suppliers?: Listed }): PartyFinderService {
  return {
    customer: async (_user: unknown, said: string, shopId?: string) => pickCustomer(said, ((await rowsOf(services.customers)) as Array<Parameters<typeof pickCustomer>[1][number]>).filter((c) => !shopId || !c.shopId || c.shopId === shopId)),
    supplier: async (_user: unknown, said: string) => pickSupplier(said, await rowsOf(services.suppliers)),
  } as unknown as PartyFinderService;
}
