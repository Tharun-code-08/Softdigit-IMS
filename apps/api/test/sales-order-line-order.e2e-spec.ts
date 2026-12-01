import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Lines = { items: { quantity: string | number }[] };

/**
 * A sales order's lines keep the order they were entered in: on the order, its delivery note and its invoice. All
 * lines of an order are written together and share their creation time, so before line numbers they could come
 * back shuffled (an invoice listing the order's second line first).
 */
describe('Sales order line order (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const quantities = (doc: Lines) => doc.items.map((i) => Number(i.quantity));

  it('lists the lines as entered on the order, its delivery and its invoice', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'dispatch', enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
    const api = authed(app, ctx.token);
    const gr = ok<{ id: string }>(await api.post('/api/v1/goods-receipts').send({ grDate: todayDateString(), shopId: ctx.shopId, supplierName: 'Lines Supplier', items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 100, purchaseRate: 10 })] }));
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));

    const entered = [5, 1, 4, 2, 3, 6];
    const so = ok<{ id: string } & Lines>(
      await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, orderDate: todayDateString(), customerId: ctx.customerId, items: entered.map((quantity) => ({ productId: ctx.productId, quantity, uom: 'PCS', unitPrice: 50, taxRate: 0 })) }),
    );
    expect(quantities(so)).toEqual(entered);
    // Lines written together tie on their creation time, so which comes first was down to the database. Here the
    // first line is made to look created later: ordered by creation time it would come last; by line number it stays first.
    const first = await TenantContext.runWithSystemAccess(() => app.get(PrismaService).salesOrderItem.findFirstOrThrow({ where: { soHeaderId: so.id, quantity: entered[0] } }));
    await TenantContext.runWithSystemAccess(() => app.get(PrismaService).salesOrderItem.update({ where: { id: first.id }, data: { createdAt: new Date(Date.now() + 60_000) } }));
    expect(quantities(ok<Lines>(await api.get(`/api/v1/sales-orders/${so.id}`)))).toEqual(entered);
    ok(await api.post(`/api/v1/sales-orders/${so.id}/confirm`));

    const note = ok<{ id: string } & Lines>(await api.post('/api/v1/delivery-notes').send({ salesOrderId: so.id }));
    expect(quantities(note)).toEqual(entered);
    ok(await api.post(`/api/v1/delivery-notes/${note.id}/post`));
    expect(quantities(ok<Lines>(await api.get(`/api/v1/delivery-notes/${note.id}`)))).toEqual(entered);

    const invoice = ok<Lines>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, deliveryNoteId: note.id }));
    expect(quantities(invoice)).toEqual(entered);
  });
});
