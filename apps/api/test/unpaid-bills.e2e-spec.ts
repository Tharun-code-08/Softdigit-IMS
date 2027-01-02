import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

const STATES = ['DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'VOID'] as const;

/** `unpaid=true` on both lists of bills: what still has something to pay, beside the search, the shop and a status. */
describe('Unpaid bills (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let a: WorkflowContext;
  let b: WorkflowContext;
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    a = await seedWorkflowMasterData(app);
    b = await seedWorkflowMasterData(app);
  });
  afterAll(async () => {
    if (app) await app.close();
  });

  // Not it.each: the test kit gives only plain tests their access to the database.
  for (const list of ['invoices', 'supplier-bills'] as const) {
    it(`narrows the ${list} to those with something left to pay`, async () => {
      if (!E2E_DB_ENABLED) return;
      const tag = uniqueCode('UNP');
      const date = new Date(todayDateString());
      const second = await prisma.shop.create({ data: { companyId: a.companyId, shopNumber: `${tag}-2`.slice(0, 20), shopName: 'Second', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `${tag.toLowerCase()}@e2e.local` } });
      const make = async (ctx: WorkflowContext, number: string, status: (typeof STATES)[number], shopId = ctx.shopId) => {
        if (list === 'invoices') await prisma.invoiceHeader.create({ data: { invoiceNumber: number, invoiceDate: date, customerId: ctx.customerId, shopId, status, totalValue: 100 } });
        else await prisma.supplierBillHeader.create({ data: { billNumber: number, billDate: date, supplierId: ctx.supplierId, shopId, status, totalValue: 100 } });
      };
      for (const status of STATES) await make(a, `${tag}-${status}`, status);
      await make(a, `${tag}-FAR`, 'ISSUED', second.id);
      await make(b, `${tag}-ELSEWHERE`, 'ISSUED');

      const api = authed(app, a.token);
      const numbers = async (query: object) =>
        unwrap<{ invoiceNumber?: string; billNumber?: string }[]>((await api.get(`/api/v1/${list}`).query({ search: tag, take: 100, ...query }).expect(200)).body)
          .map((row) => (row.invoiceNumber ?? row.billNumber ?? '').slice(tag.length + 1))
          .sort();

      expect(await numbers({ unpaid: true })).toEqual(['FAR', 'ISSUED', 'PARTIALLY_PAID']);
      expect(await numbers({ unpaid: true, shop_id: a.shopId })).toEqual(['ISSUED', 'PARTIALLY_PAID']);
      expect(await numbers({ unpaid: true, search: `${tag}-PART` })).toEqual(['PARTIALLY_PAID']);
      expect(await numbers({ unpaid: true, status: 'PAID' })).toEqual([]);
      expect(await numbers({ unpaid: false })).toHaveLength(6);
      expect(await numbers({})).toHaveLength(6);
      await api.get(`/api/v1/${list}`).query({ unpaid: true, shop_id: b.shopId }).expect(403);
    });
  }
});
