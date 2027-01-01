/**
 * A request about another shop than the one that the person works in by now, such as a document that was queued before they changed
 * it. The server takes the header for the default of this request; it gives nobody a right in a shop.
 */
/** The name of no shop: the server then takes the one they belong to. Left out, the request client would name the one they work in. */
const OWN_SHOP = 'none';
/** `shopId`: that of what the request is about. Null where nothing says it: then it is asked as from the shop that they belong to. */
export const inShop = (shopId: string | null): Record<string, string> => ({ 'X-Shop-Id': shopId || OWN_SHOP });
