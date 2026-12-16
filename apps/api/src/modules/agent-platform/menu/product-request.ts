/** "edit product basmati rice": which product the person wants to change. */
export type EditProductRequest = { query: string };

const EDIT = /^(?:(?:please|pls)\s+)?(?:edit|update|change|modify)\s+(?:the\s+)?(?:product|item)\s+(.{2,60}?)\s*[.!]?$/i;

/**
 * Understood in code, with no assistant call, and only with the word "product" (or "item") after the verb, so a sentence that
 * the assistant can act on ("change the price of sugar to 50", "update stock") is left to it. A request that finds no product
 * is passed on to the assistant as well.
 */
export function parseEditProductRequest(text: string): EditProductRequest | null {
  const m = EDIT.exec(text.trim().replace(/\s+/g, ' '));
  const query = m?.[1]?.trim();
  return query ? { query } : null;
}
