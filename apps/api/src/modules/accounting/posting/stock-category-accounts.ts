import type { LedgerTx } from '../../../common/ledger-port/ledger-port';

/**
 * The stock account a product category's stock posts to: the chart account the company mapped the category to
 * (`product_categories.stock_account_id`), resolved from the shop the voucher is anchored to. A category with no
 * mapping — a product with no category at all — gives null, and the caller leaves the line on Stock In Hand.
 *
 * The resolver is only called while a voucher's lines are built, which happens after the books turned out active,
 * so a company without accounting reads nothing. Each call caches per name; the chart itself is read at most once
 * per voucher build.
 */
export function categoryStockAccountResolver(tx: LedgerTx, shopId: string) {
  const lookups = new Map<string, Promise<string | null>>();
  let chart: Promise<Map<string, string>> | null = null;
  // Keyed by the category as the products carry it, folded to lower case; the category list is unique by name ignoring case.
  const accountsByName = () => {
    chart ??= (async () => {
      const companyId = (await tx.shop.findUnique({ where: { id: shopId }, select: { companyId: true } }))?.companyId;
      if (!companyId) return new Map<string, string>();
      const rows = await tx.productCategory.findMany({
        where: { companyId, deletedAt: null, stockAccountId: { not: null } },
        select: { name: true, stockAccountId: true },
      });
      return new Map(rows.map((r) => [r.name.toLowerCase(), r.stockAccountId as string]));
    })();
    return chart;
  };
  return (category: string | null): Promise<string | null> => {
    const name = category?.trim().toLowerCase();
    if (!name) return Promise.resolve(null);
    const lookup = lookups.get(name);
    if (lookup) return lookup;
    const account = accountsByName().then((accounts) => accounts.get(name) ?? null);
    lookups.set(name, account);
    return account;
  };
}
