/* Specs mock one row or one balance; these answer the batched reads of the services from those same mocks. */

type OneBalance = { resolveBalance: (tx: unknown, shopId: string, productId: string) => Promise<unknown> };

/** Adds resolveBalances to a stock mock, answered by its resolveBalance for each product once. */
export function withBatchedBalances<T extends OneBalance>(stock: T) {
  return Object.assign(stock, {
    resolveBalances: jest.fn(async (tx: unknown, shopId: string, productIds: readonly string[]) => {
      const balances = new Map<string, unknown>();
      for (const id of new Set(productIds)) balances.set(id, await stock.resolveBalance(tx, shopId, id));
      return balances;
    }),
  });
}

type Where = Record<string, unknown>;

/** A `findMany` over `field: { in: [...] }`, answered by a one-row mock for each value; a row not found is left out. */
export function manyFrom(one: (args: { where: Where }) => Promise<unknown>, field: string) {
  return jest.fn(async ({ where }: { where: Where }) => {
    const rows: unknown[] = [];
    for (const value of (where[field] as { in: string[] }).in) {
      const row = await one({ where: { ...where, [field]: value } });
      if (row) rows.push({ ...(row as object), [field]: value });
    }
    return rows;
  });
}
