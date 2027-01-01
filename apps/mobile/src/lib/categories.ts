/** The product categories of the company. Pure rules, tested in categories.test.ts; hooks/use-catalogue asks the server. */

/** `defaultHsnCode`: the HSN code that most of its products have. */
export type Category = { id: string; name: string; code: string; defaultHsnCode: string | null };

export function toCategories(rows: unknown): Category[] {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((raw: unknown) => {
    const { id, name, code, defaultHsnCode } = (raw ?? {}) as Record<string, unknown>;
    if (typeof name !== 'string' || !name) return [];
    return [{ id: String(id ?? ''), name, code: String(code ?? ''), defaultHsnCode: typeof defaultHsnCode === 'string' && defaultHsnCode ? defaultHsnCode : null }];
  });
}

export const sameCategory = (categories: readonly Category[], name: string): Category | undefined =>
  categories.find((category) => category.name.trim().toLowerCase() === name.trim().toLowerCase());

/**
 * A code that no category has yet. The server makes one from the first letters of the name, which two names can share ("Grocery"
 * and "Groceries"), and it makes the same one for every name in another script.
 */
export function freeCategoryCode(categories: readonly Category[], name: string): string {
  const taken = new Set(categories.map(({ code }) => code.toUpperCase()));
  const begins = name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'CAT';
  let code = begins;
  for (let next = 2; taken.has(code); next += 1) code = `${begins}${next}`;
  return code;
}
