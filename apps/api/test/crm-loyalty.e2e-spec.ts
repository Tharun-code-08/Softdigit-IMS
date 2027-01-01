import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { TenantBackupService } from '../src/modules/backup/tenant-backup.service';
import { CareSweep } from '../src/modules/crm/care/care-sweep.service';
import { LoyaltyService } from '../src/modules/crm/loyalty/loyalty.service';
import { CrmSetupService } from '../src/modules/crm/setup/crm-setup.service';
import { STARTER_SETUP, type LoyaltyRule } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

const DAY = 86_400_000;
/** A day counted from today in India, where the company's calendar is. */
const dayFrom = (days: number) => new Date(Date.now() + 5.5 * 3_600_000 + days * DAY);
const dayText = (days: number) => dayFrom(days).toISOString().slice(0, 10);
const features = { ...STARTER_SETUP.features, loyalty: true, care: true };
const RULE: LoyaltyRule = { pointsPer100: 2, expiryMonths: 12, referralPoints: 50, startsOn: dayText(-30) };

/** Points for purchases, the referral reward and birthdays (#1176). */
describe('CRM points and birthdays (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let [priya, meera] = [] as unknown as Person[];
  jest.setTimeout(240_000);

  const as = <T>(companyId: string, work: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const db = <T>(work: () => Promise<T>) => as(crm.owner.companyId, work);
  const call = (who: string, method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, status = 200, body?: Json) => crm.call(who, method, `/crm${path}`, status, body);
  const customer = async (name = 'Buyer') => (await crm.call(crm.owner.token, 'post', '/customers', 201, { customerName: `${name} ${randomUUID().slice(0, 6)}`, shopId: crm.shopA, phone: `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}` })).id as string;
  const invoice = (customerId: string, totalValue: number, more: Json = {}) => db(() => crm.prisma.invoiceHeader.create({ data: { invoiceNumber: `L-${randomUUID().slice(0, 12)}`, invoiceDate: dayFrom(-1), customerId, shopId: crm.shopA, status: 'ISSUED', currency: 'INR', totalValue, ...more } as never }));
  const points = (customerId: string, who = crm.owner.token, status = 200) => call(who, 'get', `/loyalty/customers/${customerId}`, status);
  const sweep = () => app.get(LoyaltyService, { strict: false }).sweep();

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    await crm.publish({ features, loyalty: RULE });
    [priya, meera] = [await crm.person('Priya'), await crm.person('Meera', crm.shopB)];
  });
  afterAll(async () => { if (app) await app.close(); });

  it('counts each invoice once, without tax, and only what the rule covers', async () => {
    if (!E2E_DB_ENABLED) return;
    const id = await customer();
    await invoice(id, 1180, { taxAmount: 180 });
    await invoice(id, 250);
    await invoice(id, 90);
    await invoice(id, 5000, { invoiceDate: dayFrom(-60) });
    await invoice(id, 5000, { status: 'DRAFT' });
    await invoice(id, 5000, { isOpening: true });
    await invoice(id, 5000, { status: 'VOID' });
    await Promise.all([sweep(), points(id), points(id)]);
    await sweep();
    const now = await points(id);
    expect(now).toMatchObject({ balance: 24, total: 2, mayCorrect: true });
    expect(now.entries.map((one: Json) => [one.kind, one.points]).sort()).toEqual([['SALE', 20], ['SALE', 4]]);
    expect(now.ends).toMatchObject({ points: 24 });
  });

  it('takes off what came back and what was voided, by the rate the sale was counted with', async () => {
    if (!E2E_DB_ENABLED) return;
    const id = await customer();
    const sale = await invoice(id, 1180, { taxAmount: 180 });
    const gone = await invoice(id, 500);
    expect((await points(id)).balance).toBe(30);
    // Half of it came back, tax included; the customer got the money, so the invoice itself says nothing of it.
    await db(() => crm.prisma.creditNote.create({ data: { creditNumber: `C-${randomUUID().slice(0, 8)}`, creditDate: dayFrom(0), shopId: crm.shopA, customerId: id, invoiceId: sale.id, status: 'ISSUED', amount: 590 } }));
    await db(() => crm.prisma.invoiceHeader.update({ where: { id: gone.id }, data: { status: 'VOID' } }));
    await crm.publish({ loyalty: { ...RULE, pointsPer100: 7 } });
    await sweep();
    expect((await points(id)).balance).toBe(10);
    // And with the points switched off in the rule, returns are still taken off.
    await crm.publish({ loyalty: { ...RULE, pointsPer100: 0 } });
    await db(() => crm.prisma.invoiceHeader.update({ where: { id: sale.id }, data: { creditedValue: 1180 } }));
    expect(await points(id)).toMatchObject({ balance: 0, total: 2 });
    await crm.publish({ loyalty: RULE });
  });

  it('staff write down what was used, never more than there is, and a manager corrects', async () => {
    if (!E2E_DB_ENABLED) return;
    const id = await customer();
    await invoice(id, 1000);
    const key = randomUUID();
    const use = (body: Json, status = 200, who = priya.token) => call(who, 'post', `/loyalty/customers/${id}/used`, status, { key: randomUUID(), ...body });
    expect(await use({ points: 15, note: 'A mug', key })).toMatchObject({ balance: 5, mayCorrect: false });
    expect(await use({ points: 15, note: 'A mug', key })).toMatchObject({ balance: 5 });
    expect(await use({ points: 6 }, 400)).toMatchObject({ code: 'NOT_ENOUGH_POINTS' });
    await use({ points: 0 }, 400);
    // Two at the same moment do not use the same points.
    const both = await Promise.all([0, 1].map(() => crm.send(priya.token, 'post', `/crm/loyalty/customers/${id}/used`).send({ points: 5, key: randomUUID() })));
    expect(both.map((one) => one.status).sort()).toEqual([200, 400]);
    await call(priya.token, 'post', `/loyalty/customers/${id}/correct`, 403, { points: 10, note: 'Gift', key: randomUUID() });
    await call(crm.owner.token, 'post', `/loyalty/customers/${id}/correct`, 400, { points: 10, note: '', key: randomUUID() });
    const now = await call(crm.owner.token, 'post', `/loyalty/customers/${id}/correct`, 200, { points: 10, note: 'Forgotten sale', key: randomUUID() });
    expect(now).toMatchObject({ balance: 10 });
    expect(now.entries[0]).toMatchObject({ kind: 'CORRECTION', points: 10, note: 'Forgotten sale' });
    // The invoice is as it was.
    expect((await db(() => crm.prisma.invoiceHeader.findFirstOrThrow({ where: { customerId: id } }))).totalValue.toString()).toBe('1000');
    // Another shop, another company, and a company that has it off.
    await points(id, meera.token, 404);
    const other = await crmCompany(app);
    await other.publish({ features });
    await other.call(other.owner.token, 'get', `/crm/loyalty/customers/${id}`, 404);
    await crm.publish({ features: { ...features, loyalty: false } });
    await points(id, priya.token, 403);
    await crm.publish({ features });
  });

  it('thanks whoever sent somebody, once that person has bought for the first time', async () => {
    if (!E2E_DB_ENABLED) return;
    const [sender, old] = [await customer('Sender'), await customer('Old friend')];
    const lead = await crm.lead(crm.owner.token, { name: 'New Friend' });
    await call(crm.owner.token, 'put', `/leads/${lead.id}/referral`, 200, { customerId: sender });
    expect((await points(sender)).balance).toBe(0);
    await call(crm.owner.token, 'post', `/leads/${lead.id}/convert`, 200, {});
    const buyer = (await call(crm.owner.token, 'get', `/leads/${lead.id}`)).customerId as string;
    expect((await points(sender)).balance).toBe(0);
    await invoice(buyer, 300, { invoiceDate: dayFrom(0) });
    await sweep();
    await invoice(buyer, 300, { invoiceDate: dayFrom(0) });
    await sweep();
    expect(await points(sender)).toMatchObject({ balance: 50, entries: [{ kind: 'REFERRAL', points: 50 }] });
    // Somebody who bought here before was no stranger.
    await invoice(old, 300, { invoiceDate: dayFrom(-20) });
    const known = await crm.lead(crm.owner.token, { name: 'Old friend' });
    await call(crm.owner.token, 'put', `/leads/${known.id}/referral`, 200, { customerId: sender });
    await db(() => crm.prisma.crmLead.update({ where: { id: known.id }, data: { customerId: old } }));
    await invoice(old, 300, { invoiceDate: dayFrom(0) });
    await sweep();
    expect((await points(sender)).balance).toBe(50);
  });

  it('come back from a backup as they were, and no sale is counted a second time', async () => {
    if (!E2E_DB_ENABLED) return;
    const from = await crmCompany(app);
    await from.publish({ features, loyalty: RULE });
    const { id } = await from.call(from.owner.token, 'post', '/customers', 201, { customerName: 'Kept', shopId: from.shopA });
    await as(from.owner.companyId, () => from.prisma.invoiceHeader.create({ data: { invoiceNumber: 'B-1', invoiceDate: dayFrom(-1), customerId: id, shopId: from.shopA, status: 'ISSUED', currency: 'INR', totalValue: 1000 } }));
    // Neither of these gives points, and the file does not say why: one is a balance from before, the other came back whole.
    for (const more of [{ invoiceNumber: 'B-2', isOpening: true }, { invoiceNumber: 'B-3', creditedValue: 1000 }]) await as(from.owner.companyId, () => from.prisma.invoiceHeader.create({ data: { invoiceDate: dayFrom(-1), customerId: id, shopId: from.shopA, status: 'ISSUED', currency: 'INR', totalValue: 1000, ...more } }));
    await from.call(from.owner.token, 'post', `/crm/loyalty/customers/${id}/used`, 200, { points: 5, key: randomUUID() });
    const backups = app.get(TenantBackupService, { strict: false });
    const payload = backups.parseBackupBuffer(backups.serializeBackup(await as(from.owner.companyId, () => backups.exportCompany(from.owner.companyId))));
    const tag = randomUUID().slice(0, 8);
    const target = (await TenantContext.runWithSystemAccess(async () => await from.prisma.company.create({ data: { companyCode: `RST-${tag}`, companyName: `Restored ${tag}`, isActive: false, subscriptionPlan: 'PLUS', subscriptionStatus: 'ACTIVE', billingCycle: 'YEARLY' } }))).id;
    await as(target, () => backups.applyTenantReplace(target, { ...payload, shops: payload.shops.map((shop, i) => ({ ...shop, shopNumber: `RST-${i}-${tag}` })) }, from.owner.user.id));
    const loyalty = app.get(LoyaltyService, { strict: false }) as unknown as { count: (companyId: string, rule: LoyaltyRule) => Promise<number> };
    const { document } = await as(target, () => app.get(CrmSetupService, { strict: false }).live(target));
    expect(document.loyalty).toEqual({ ...RULE, startsOn: dayText(0) });
    await as(target, () => loyalty.count(target, document.loyalty));
    const rows = await as(target, () => from.prisma.crmLoyaltyEntry.findMany({ where: { companyId: target }, orderBy: { points: 'asc' } }));
    expect(rows.map((one) => [one.kind, one.points])).toEqual([['USED', -5], ['SALE', 20]]);
  });

  it('a birthday is kept with the person, shows in My day and becomes a greeting or a task, once a year', async () => {
    if (!E2E_DB_ENABLED) return;
    const today = dayText(0).slice(5);
    const lead = await crm.lead(priya.token, { name: 'Birthday Child' });
    expect(await call(priya.token, 'patch', `/people/${lead.contactId}`, 200, { birthday: today })).toMatchObject({ birthday: today });
    await call(priya.token, 'patch', `/people/${lead.contactId}`, 400, { birthday: '02-31' });
    expect((await call(priya.token, 'get', '/my-day')).birthdays).toEqual([expect.objectContaining({ id: lead.contactId, name: 'Birthday Child' })]);
    expect(JSON.stringify((await call(meera.token, 'get', '/my-day')).birthdays)).not.toContain('Birthday');
    await call(crm.owner.token, 'post', `/leads/${lead.id}/convert`, 200, {});
    const rule = await call(crm.owner.token, 'post', '/care/rules', 201, { name: 'Birthdays', shopId: crm.shopA, kind: 'BIRTHDAY', days: 3, active: true, templateId: null });
    const care = app.get(CareSweep, { strict: false });
    await care.company(crm.owner.companyId);
    await care.company(crm.owner.companyId);
    expect((await call(priya.token, 'get', '/care/items')).filter((one: Json) => one.kind === 'BIRTHDAY')).toEqual([expect.objectContaining({ about: 'Birthday Child' })]);
    await call(crm.owner.token, 'delete', `/care/rules/${rule.id}`);

    // Two who become one keep it, and it can be taken out again.
    const twin = await crm.lead(priya.token, { name: 'Twin' });
    await call(crm.owner.token, 'post', '/people/merge', 200, { keepId: twin.contactId, otherId: lead.contactId });
    expect((await call(crm.owner.token, 'get', `/people/${twin.contactId}`)).birthday).toBe(today);
    expect((await call(crm.owner.token, 'patch', `/people/${twin.contactId}`, 200, { birthday: null })).birthday).toBeNull();
    await crm.publish({ features: { ...features, loyalty: false } });
    await call(priya.token, 'patch', `/people/${twin.contactId}`, 403, { birthday: today });
    expect((await call(priya.token, 'get', '/my-day')).birthdays).toBeNull();
    await crm.publish({ features });
  });
});
