import { E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString } from './helpers/e2e-http';
import { asSystem, WhatsAppShop } from './whatsapp-cases/harness';

/** "What is on PO 1?" on WhatsApp: the order is opened as the person who is linked, and the answer comes from it. Only the model is a stand-in. */
const describeDb = E2E_DB_ENABLED ? describe : describe.skip;
const shop = new WhatsAppShop({ products: [{ code: 'PEN01', name: 'Blue Pen', uom: 'pcs', category: 'Stationery', buy: 8, sell: 10 }], suppliers: ['Anbu Traders'], customers: [] });

beforeAll(async () => {
  if (E2E_DB_ENABLED) await shop.open();
}, 300_000);
afterAll(async () => {
  await shop.close();
});

describeDb('WhatsApp: what is on an order (e2e)', () => {
  jest.setTimeout(60_000);

  it('is answered from the order itself, in the one shop that was named', async () => {
    const order = (shopId: string, orderQty: number) => shop.post('purchase-orders', { poDate: todayDateString(), shopId, supplier: 'Anbu Traders', items: [{ productId: shop.id('PEN01'), orderQty, rate: 8 }] });
    await order(shop.ctx.shopId, 37);

    let told = '';
    shop.useModel(async (request) => {
      told = (await request.executeTool({ id: 'call-1', name: 'open_record', input: { kind: 'purchase-order', number: 'PO 1' } })).content;
      const { number, lines } = JSON.parse(told) as { number: string; lines: Array<{ name: string; ordered: number }> };
      return `*${number}*: ${lines.map((line) => `${line.ordered} ${line.name}`).join(', ')}`;
    });
    const reply = await shop.say('what is on PO 1?');
    expect(shop.asked.at(-1)!.tools.map((tool) => tool.name)).toContain('open_record');
    expect(JSON.parse(told)).toMatchObject({ state: 'Not confirmed yet', supplier: 'Anbu Traders', shop: 'Main Store', lines: [{ name: 'Blue Pen', ordered: 37 }] });
    expect(reply).toContain('37 Blue Pen');

    // The second store has a number one of its own by now: the person is asked which, and the store's name settles it.
    const { id } = await order(shop.secondShopId, 12);
    await asSystem(() => shop.prisma.purchaseOrderHeader.update({ where: { id }, data: { poNumber: 'PO-00001' } }));
    const both = await shop.call('open_record', { kind: 'purchase-order', number: 'PO 1' });
    expect(JSON.parse(both.told)).toEqual({ clarify: expect.stringMatching(/Main Store.*Second Store|Second Store.*Main Store/) });
    const named = await shop.call('open_record', { kind: 'purchase-order', number: 'PO 1', shop_id: 'Second Store' });
    expect(JSON.parse(named.told)).toMatchObject({ shop: 'Second Store', lines: [{ ordered: 12 }] });
  });
});
