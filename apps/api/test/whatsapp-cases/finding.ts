import { AMBIGUOUS, CUSTOMERS, NAMES, PRODUCTS, SUPPLIERS } from './cases';
import { E2E_DB_ENABLED } from '../helpers/e2e-bootstrap';
import { anyText, WhatsAppShop } from './harness';

/** Every place a product is named in a chat, with the call it becomes. */
export const PLACES: Record<string, (said: string) => [string, Record<string, unknown>]> = {
  'purchase order': (s) => ['create_purchase_order', { supplier: 'Kumar Agencies', items: [{ product_query: s, quantity: 10 }] }],
  'sales order': (s) => ['create_sales_order', { customer_query: 'Asha Stores', items: [{ product_query: s, quantity: 10 }] }],
  'goods receipt': (s) => ['create_goods_receipt', { supplier_name: 'Kumar Agencies', items: [{ product_query: s, quantity: 10 }] }],
  'goods issue': (s) => ['create_goods_issue', { issue_type: 'Production', items: [{ product_query: s, quantity: 1 }] }],
  'write-off': (s) => ['write_off_stock', { product_query: s, quantity: 1, reason: 'damaged' }],
  'stock transfer': (s) => ['create_stock_transfer', { from_shop: 'Main Store', to_shop: 'Second Store', items: [{ product_query: s, quantity: 1 }] }],
  'price change': (s) => ['update_product', { product_query: s, selling_price: 99 }],
  'remove product': (s) => ['remove_product', { product_query: s }],
  'stock question': (s) => ['check_stock', { query: s }],
  'product search': (s) => ['search_products', { search: s }],
  'typed list': (s) => ['draft_stock_change_from_message', { action: 'price_change', lines: [{ name: s, rate: 99 }] }],
};


/** Each way of writing each product (cases.ts), in the places given. Spread over several spec files, which run side by side. */
export function checkFinding(places: string[]): void {
  const shop = new WhatsAppShop({ products: PRODUCTS, suppliers: SUPPLIERS, customers: CUSTOMERS });
  const { call, holds, shown, nameOf } = { call: shop.call.bind(shop), holds: shop.holds.bind(shop), shown: shop.shown.bind(shop), nameOf: shop.nameOf.bind(shop) };
  beforeAll(async () => {
    if (E2E_DB_ENABLED) await shop.open();
  }, 300_000);
  afterAll(() => shop.close());

  (E2E_DB_ENABLED ? describe : describe.skip)('WhatsApp finds the product however it is written (e2e)', () => {
    jest.setTimeout(60_000);
    for (const place of places) {
      const make = PLACES[place]!;
      describe(`finds the product: ${place}`, () => {
        for (const c of NAMES) {
          it(`[${c.why}] "${c.said}" is ${nameOf(c.wants)}`, async () => {
            const { told, task } = await call(...make(c.said));
            if (holds(task, c.wants)) return;
            expect({ told: told.slice(0, 300), shows: shown(told, c.said) }).toEqual({ told: anyText(), shows: expect.arrayContaining([c.wants]) });
          });
        }
      });

      describe(`shows every product that fits: ${place}`, () => {
        for (const c of AMBIGUOUS) {
          it(`"${c.said}" could be ${c.fits.length} products`, async () => {
            const { told, task } = await call(...make(c.said));
            const onDraft = c.fits.filter((code) => holds(task, code));
            // One picked for the person is wrong; an open line offers all of them on the draft itself.
            if (c.fits.some((code) => shop.takes(task, code))) throw new Error(`One was picked for the person: ${told.slice(0, 200)}`);
            expect({ told: told.slice(0, 200), shows: [...new Set([...shown(told, c.said), ...onDraft])] }).toEqual({ told: anyText(), shows: expect.arrayContaining(c.fits) });
          });
        }
      });
    }
  });
}
