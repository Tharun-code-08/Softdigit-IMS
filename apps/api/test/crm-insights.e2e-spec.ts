import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { INSIGHT_LIMITS } from '../src/modules/crm/insights/insights.service';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

const DAY = 86_400_000;
const ON = { ...STARTER_SETUP.features, insights: true, deals: true };

/** Estimates from past sales, each beside what really happened (#1098). The arithmetic itself is in insights-math.spec. */
describe('CRM estimates (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  jest.setTimeout(240_000);

  const db = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  /** Today in India, where the company's calendar is. */
  const today = () => new Date(new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10));
  const daysAgo = (days: number) => new Date(today().getTime() - days * DAY);
  /** The 10th of a month, so many months back. */
  const monthsAgo = (months: number) => new Date(Date.UTC(today().getUTCFullYear(), today().getUTCMonth() - months, 10));
  const invoice = (customerId: string, invoiceDate: Date, totalValue: number, more: Json = {}) => ({ id: randomUUID(), invoiceNumber: `T-${randomUUID().slice(0, 12)}`, invoiceDate, customerId, shopId: crm.shopA, status: 'ISSUED' as const, currency: 'INR', totalValue, ...more });
  const customers = async (prefix: string, count: number) => {
    const rows = Array.from({ length: count }, (_, i) => ({ id: randomUUID(), customerCode: `${prefix}-${i}`, customerName: `${prefix} ${i}`, phone: `98${String(10_000_000 + i)}`, shopId: crm.shopA }));
    await db(() => crm.prisma.customer.createMany({ data: rows }));
    return rows;
  };
  const read = (status = 200, token = crm.owner.token, shopId = crm.shopA) => crm.call(token, 'get', `/crm/insights?shopId=${shopId}`, status);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    await crm.publish({ features: ON });
  });
  afterAll(async () => { if (app) await app.close(); });

  it('says that it cannot tell while there is too little', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await read()).toMatchObject({ sales: { enough: false, months: 0 }, risk: { total: 0, customers: [], check: { enough: false } }, worth: { enough: false, people: 0 }, patterns: [] });
  });

  it('is only for whoever manages the shop and may see its sales', async () => {
    if (!E2E_DB_ENABLED) return;
    const [seller, there] = [await crm.person('Seller'), await crm.person('There', crm.shopB)];
    await read(403, seller.token);
    const key = rolePermissionsKey(crm.owner.companyId);
    const rights = ['shop:read', 'crm_lead:read', 'crm_lead:manage'];
    await crm.prisma.systemSetting.create({ data: { key, value: { SALES: rights } } });
    // Managing leads is not yet seeing what customers bought.
    await read(403, seller.token);
    await crm.prisma.systemSetting.update({ where: { key }, data: { value: { SALES: [...rights, 'report:view'] } } });
    const other = await crm.person('Manager');
    await read(200, other.token);
    await read(403, other.token, crm.shopB);
    const elsewhere = await crmCompany(app);
    await elsewhere.publish({ features: ON });
    await elsewhere.call(elsewhere.owner.token, 'get', `/crm/insights?shopId=${crm.shopA}`, 403);
    expect(there.id).toBeTruthy();
    await crm.publish({ features: { ...ON, insights: false } });
    expect(await read(403)).toMatchObject({ code: 'CRM_FEATURE_OFF' });
    await crm.publish({ features: ON });
  });

  it('counts sales, credits and customers as they were, and checks itself on the past', async () => {
    if (!E2E_DB_ENABLED) return;
    const [away, here, once] = [await customers('Away', 21), await customers('Here', 21), await customers('Once', 1)];
    const rows = [
      // Every 20 days, until 150 days ago; the first of them came back since.
      ...away.flatMap((one, i) => [210, 190, 170, 150, ...(i === 0 ? [30] : [])].map((days) => invoice(one.id, daysAgo(days), 1_000 + i))),
      // Every 30 days until now.
      ...here.flatMap((one) => [220, 190, 160, 130, 100, 70, 40, 10].map((days) => invoice(one.id, daysAgo(days), 500))),
      // What must not count: an old balance, a draft, and one that was credited in full.
      invoice(once[0]!.id, monthsAgo(20), 9_999_999, { isOpening: true }),
      invoice(once[0]!.id, monthsAgo(1), 9_999_999, { status: 'DRAFT' }),
      invoice(once[0]!.id, monthsAgo(1), 7_777_777, { creditedValue: 7_777_777 }),
      ...Array.from({ length: 12 }, (_, i) => invoice(once[0]!.id, monthsAgo(i + 1), 1_000_000, i === 0 ? { creditedValue: 400_000 } : {})),
    ];
    await db(async () => {
      await crm.prisma.invoiceHeader.createMany({ data: rows });
      await crm.prisma.invoiceItem.createMany({ data: rows.map((row) => ({ invoiceId: row.id, lineNo: 1, productId: crm.owner.productId, description: 'Item', quantity: 1, uom: 'EA', unitPrice: row.totalValue, taxableValue: row.totalValue, lineValue: row.totalValue })) });
    });
    const found = await read();
    const net = (month: string) => rows.filter((row) => !('isOpening' in row) && row.status === 'ISSUED' && row.invoiceDate.toISOString().startsWith(month)).reduce((sum, row) => sum + row.totalValue - ((row as Json).creditedValue ?? 0), 0);
    expect(found.sales.enough).toBe(true);
    expect(found.sales.past).toHaveLength(6);
    for (const one of found.sales.past) expect(one.was).toBeCloseTo(net(one.month), 0);
    expect(found.sales.missed).toEqual(expect.any(Number));

    // The one that came back 30 days ago is within twice its usual time.
    expect(found.risk.total).toBe(20);
    expect(found.risk.customers[0]).toMatchObject({ name: 'Away 20', usualGap: 20, away: 150, lastYear: 4_080 });
    expect(JSON.stringify(found.risk.customers)).not.toMatch(/Here|Once|Away 0"/);
    expect(found.risk.check).toEqual({ enough: true, marked: 21, stayedAway: 95, others: 22, othersStayedAway: 0 });
    expect(found.patterns).toMatchObject([{ customers: 43, again: expect.any(Number), usualGap: expect.any(Number) }]);
    expect(found.stages[0].stages[0]).toMatchObject({ key: 'new', won: null });
  });

  it('refuses a shop that is too big instead of holding everything up', async () => {
    if (!E2E_DB_ENABLED) return;
    const before = { ...INSIGHT_LIMITS };
    try {
      INSIGHT_LIMITS.rows = 5;
      expect((await read(400)).message).toMatch(/too many sales/);
    } finally {
      Object.assign(INSIGHT_LIMITS, before);
    }
  });
});
