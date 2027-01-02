import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { asSystem, EXPECTED, ok, receive, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type LedgerRow = {
  id: string;
  transaction_date: string;
  transaction_type: string;
  product_code: string;
  description: string;
  in_qty: string;
  out_qty: string;
  balance_qty: string;
  reference_number: string;
  shop_id: string;
  shop_name: string;
};

/** Stock ledger: every stock movement in a period (30 days by default), oldest first, with the running balance per product. */
describe('Report: stock ledger (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    main = await seedReportCompany(app);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ledger = async (company: ReportCompany, query = '') =>
    unwrap<LedgerRow[]>((await company.api.get(`/api/v1/reports/stock-ledger${query}`).expect(200)).body);
  /** A second shop of the company that also keeps product A, and received 2 of it. */
  async function secondShop(company: ReportCompany) {
    const prisma = app.get(PrismaService);
    const shop = await asSystem(async () => {
      const made = await prisma.shop.create({
        data: { companyId: company.companyId, shopNumber: uniqueCode('S2').slice(0, 20), shopName: `Second shop ${company.companyId.slice(0, 6)}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `${uniqueCode('s2').toLowerCase()}@e2e.local` },
      });
      await prisma.productPlant.create({ data: { productId: company.productA.id, shopId: made.id, minStockLevel: 0 } });
      return made;
    });
    const location = ok<{ id: string }>(await company.api.post('/api/v1/storage-locations').send({ shopId: shop.id, code: 'MAIN', name: 'Main Store' }));
    await receive(app, { ...company, shopId: shop.id, storageLocationId: location.id }, company.productA.id, 2, EXPECTED.widgetA.rate);
    return shop;
  }

  /** Somebody of the company's first shop who may read reports. */
  async function warehouseLogin(company: ReportCompany) {
    const prisma = app.get(PrismaService);
    const email = `${uniqueCode('keeper').toLowerCase()}@e2e.local`;
    await asSystem(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.WAREHOUSE_STAFF } });
      await prisma.user.create({ data: { name: 'Keeper', email, passwordHash: await bcrypt.hash('E2eUser@123', 4), roleId: role.id, shopId: company.shopId, isActive: true } });
    });
    return authed(app, (await login(app, email, 'E2eUser@123')).accessToken);
  }
  const moves = (rows: LedgerRow[]) => rows.map((r) => [r.transaction_type, r.product_code, Number(r.in_qty), Number(r.out_qty), Number(r.balance_qty)]);

  it('lists every movement oldest first with quantities in and out and the balance after it', async () => {
    if (!E2E_DB_ENABLED) return;
    const rows = await ledger(main);
    expect(moves(rows)).toEqual([
      ['GOODS_RECEIPT', main.productA.code, EXPECTED.widgetA.received, 0, EXPECTED.widgetA.received],
      ['GOODS_RECEIPT', main.productB.code, EXPECTED.slowB.received, 0, EXPECTED.slowB.received],
      ['GOODS_ISSUE', main.productA.code, 0, EXPECTED.widgetA.sold, EXPECTED.widgetA.onHand],
    ]);
    expect(rows.every((r) => r.transaction_date.slice(0, 10) === todayDateString())).toBe(true);
    expect(rows[0].description).toBe(main.productA.description);
    // Receipts carry their GR number; the POS sale its sales order number.
    expect(rows[0].reference_number).toMatch(/^GR-/);
    expect(rows[2].reference_number).toMatch(/^SO-/);
  });

  it('names the document behind each movement, the sales order for a till sale', async () => {
    if (!E2E_DB_ENABLED) return;
    type Sourced = LedgerRow & { source_type: string | null; source_id: string | null };
    const company = await seedReportCompany(app);
    const report = ok<{ id: string }>(
      await company.api.post('/api/v1/damaged-stock').send({ damageDate: todayDateString(), shopId: company.shopId, productId: company.productB.id, damagedQuantity: 1, reason: 'broken' }),
    );
    ok(await company.api.post(`/api/v1/damaged-stock/${report.id}/post`).send({}));
    const plain = (await ledger(company)) as Sourced[];
    expect(plain.map((r) => r.source_type)).toEqual(['GOODS_RECEIPT', 'GOODS_RECEIPT', 'POS_SALE', 'DAMAGED_STOCK']);
    const { rows } = unwrap<{ rows: Sourced[] }>((await company.api.get('/api/v1/reports/stock-ledger?page=1&limit=25').expect(200)).body);
    expect(rows.map((r) => r.source_id)).toEqual(plain.map((r) => r.source_id).reverse());

    const [receipt, , sale, damage] = plain;
    expect(ok<{ grNumber: string }>(await company.api.get(`/api/v1/goods-receipts/${receipt.source_id}`)).grNumber).toBe(receipt.reference_number);
    expect(ok<{ soNumber: string }>(await company.api.get(`/api/v1/sales-orders/${sale.source_id}`)).soNumber).toBe(sale.reference_number);
    expect(damage.source_id).toBe(report.id);
  });

  it('narrows to a product, a shop and dates', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(moves(await ledger(main, `?product_id=${main.productA.id}`))).toEqual([
      ['GOODS_RECEIPT', main.productA.code, 20, 0, 20],
      ['GOODS_ISSUE', main.productA.code, 0, 3, 17],
    ]);
    expect(moves(await ledger(main, `?product_id=${main.productB.id}&shop_id=${main.shopId}`))).toEqual([['GOODS_RECEIPT', main.productB.code, 4, 0, 4]]);
    expect(await ledger(main, `?shop_id=${main.shopId}`)).toHaveLength(3);
    expect(await ledger(main, '?date_from=2020-01-01&date_to=2020-01-31')).toEqual([]);
    expect((await ledger(main, `?q=${encodeURIComponent(main.productB.code)}`)).map((r) => r.product_code)).toEqual([main.productB.code]);
  });

  it("names each movement's shop, and shows a product in every shop the person may see when asked", async () => {
    if (!E2E_DB_ENABLED) return;
    const company = await seedReportCompany(app);
    const second = await secondShop(company);
    const query = `?product_id=${company.productA.id}`;
    const shopsOf = (rows: LedgerRow[]) => [...new Set(rows.map((r) => r.shop_name))].sort();
    const { shopName: home } = await asSystem(() => app.get(PrismaService).shop.findUniqueOrThrow({ where: { id: company.shopId } }));
    const other = second.shopName;

    // The owner works in the first shop: a product asked for shows that one only, unless all are asked for.
    expect(shopsOf(await ledger(company, query))).toEqual([home]);
    const everywhere = await ledger(company, `${query}&all_shops=true`);
    expect(shopsOf(everywhere)).toEqual([home, other].sort());
    expect(everywhere.find((r) => r.shop_id === second.id)).toMatchObject({ shop_name: other, transaction_type: 'GOODS_RECEIPT' });
    // A shop that is named wins.
    expect(shopsOf(await ledger(company, `${query}&all_shops=true&shop_id=${second.id}`))).toEqual([other]);

    // Somebody bound to the first shop sees no other one that way.
    const keeper = await warehouseLogin(company);
    const rows = unwrap<LedgerRow[]>((await keeper.get(`/api/v1/reports/stock-ledger${query}&all_shops=true`).expect(200)).body);
    expect(shopsOf(rows)).toEqual([home]);
  });

  it('refuses a product id that is not a UUID', async () => {
    if (!E2E_DB_ENABLED) return;
    await main.api.get('/api/v1/reports/stock-ledger?product_id=abc').expect(400);
  });

  it('answers a company with no movements with no rows', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await ledger(await seedEmptyCompany(app))).toEqual([]);
  });

  it("never shows another company's movements, its product or its shop", async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await seedOtherCompany(app);
    expect(moves(await ledger(other))).toEqual([
      ['GOODS_RECEIPT', other.productA.code, 7, 0, 7],
      ['GOODS_ISSUE', other.productA.code, 0, 1, 6],
    ]);
    expect((await ledger(main)).map((r) => r.product_code)).not.toContain(other.productA.code);
    expect(await ledger(main, `?product_id=${other.productA.id}`)).toEqual([]);
    await main.api.get(`/api/v1/reports/stock-ledger?shop_id=${other.shopId}`).expect(403);
  });
});
