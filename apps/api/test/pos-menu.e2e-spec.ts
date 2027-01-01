import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Menu = { items: { id: string; name: string; portion: string; price: number }[]; version: number };

/** A branch's canteen menu: its own prices, shared by its computers, and never undone by an older copy. */
describe('POS menu (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const tea = (price: number) => ({ id: 'tea', name: 'Tea', portion: '140 ml', price });
  const url = (shopId: string) => `/api/v1/pos/menu/${shopId}`;

  it('keeps one menu per branch, and refuses a save made on an older one', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const tag = uniqueCode('PM');
    const second = await prisma.shop.create({
      data: { companyId: ctx.companyId, shopNumber: tag.slice(0, 20), shopName: `Second ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `${tag.toLowerCase()}@example.test` },
    });

    const none = await api.get(url(ctx.shopId));
    expect(none.status).toBe(200);
    expect(none.body.data).toBeNull();

    expect(ok<Menu>(await api.put(url(ctx.shopId)).send({ items: [tea(7.07)], expectedVersion: 0 })).version).toBe(1);
    ok(await api.put(url(second.id)).send({ items: [tea(9)], expectedVersion: 0 }));
    ok(await api.put(url(ctx.shopId)).send({ items: [tea(12)], expectedVersion: 1 }));
    expect(ok<Menu>(await api.get(url(ctx.shopId)))).toEqual({ items: [tea(12)], version: 2 });
    expect(ok<Menu>(await api.get(url(second.id)))).toEqual({ items: [tea(9)], version: 1 });

    // Another computer still on the first version, and one that never saw a menu.
    expect((await api.put(url(ctx.shopId)).send({ items: [tea(1)], expectedVersion: 1 })).status).toBe(409);
    expect((await api.put(url(ctx.shopId)).send({ items: [tea(1)], expectedVersion: 0 })).status).toBe(409);
    expect(ok<Menu>(await api.get(url(ctx.shopId))).items).toEqual([tea(12)]);

    // An emptied menu is a menu, not "none saved yet".
    ok(await api.put(url(ctx.shopId)).send({ items: [], expectedVersion: 2 }));
    expect(ok<Menu>(await api.get(url(ctx.shopId)))).toEqual({ items: [], version: 3 });
  });

  it("refuses another company's branch and a menu that does not read as one", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const other = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    expect((await api.get(url(other.shopId))).status).toBe(403);
    expect((await api.put(url(other.shopId)).send({ items: [tea(1)], expectedVersion: 0 })).status).toBe(403);
    expect(await prisma.posMenu.count({ where: { shopId: other.shopId } })).toBe(0);

    const bad = [[tea(-1)], [tea(1.23456)], [{ ...tea(1), name: ' ' }], [tea(1), tea(2)], [null], [{ ...tea(1), extra: true }]];
    for (const items of bad) expect((await api.put(url(ctx.shopId)).send({ items, expectedVersion: 0 })).status).toBe(400);
    expect((await api.put(url(ctx.shopId)).send({ items: [tea(1)] })).status).toBe(400);
  });
});
