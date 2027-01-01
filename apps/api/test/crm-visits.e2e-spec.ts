import type { INestApplication } from '@nestjs/common';
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { resolveRequestUser } from '../src/common/auth/membership-resolver';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { VisitsService } from '../src/modules/crm/visits/visits.service';
import { VisitPlaces } from '../src/modules/crm/visits/visit-places.service';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { setModule } from './helpers/module-config';

const features = { ...STARTER_SETUP.features, visits: true };
const dayText = (days: number) => new Date(Date.now() + 5.5 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
const PLACE = { latitude: 13.0827, longitude: 80.2707, accuracy: 12.4 };

/** Visits at customers, and who sees where somebody was (#1176). */
describe('CRM visits (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let [priya, arun, lena, meera] = [] as unknown as Person[];
  jest.setTimeout(240_000);

  const db = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const call = (as: string, method: 'get' | 'post' | 'patch' | 'delete', path: string, status = 200, body?: Json) => crm.call(as, method, `/crm${path}`, status, body);
  const visit = async (as: string, more: Json = {}, status = 201) => call(as, 'post', '/visits', status, { onDay: dayText(0), purpose: 'Show the samples', ...(more.customerId || more.leadId ? {} : { contactId: (await crm.lead(as, { name: 'To Visit' })).contactId }), ...more });
  const find = async (as: string, id: string) => (await call(as, 'get', '/visits?of=all')).find((one: Json) => one.id === id);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    await setModule(app, crm.owner, 'crm-groups', true);
    await crm.publish({ features });
    [priya, arun, lena, meera] = [await crm.person('Priya'), await crm.person('Arun'), await crm.person('Lena'), await crm.person('Meera', crm.shopB)];
    const team = await crm.call(crm.owner.token, 'post', '/crm/sales-persons', 201, { name: 'South', isGroup: true, userId: lena.id });
    await crm.call(crm.owner.token, 'post', '/crm/sales-persons', 201, { name: 'Priya', userId: priya.id, parentId: team.id });
  });
  afterAll(async () => { if (app) await app.close(); });

  it('a day is planned in order, by oneself, the team leader or a manager', async () => {
    if (!E2E_DB_ENABLED) return;
    const [one, two, three] = [await visit(priya.token), await visit(priya.token), await visit(priya.token)];
    expect([one, two, three].map((row) => row.position)).toEqual([0, 1, 2]);
    await call(priya.token, 'post', '/visits/order', 200, { ids: [three.id, one.id, two.id] });
    expect((await call(priya.token, 'get', '/visits')).map((row: Json) => row.id)).toEqual([three.id, one.id, two.id]);
    const moved = await call(priya.token, 'patch', `/visits/${two.id}`, 200, { onDay: dayText(1) });
    expect(moved).toMatchObject({ onDay: dayText(1), position: 0 });
    await call(priya.token, 'post', '/visits/order', 400, { ids: [one.id, two.id] });
    await call(arun.token, 'post', '/visits/order', 404, { ids: [one.id] });
    await call(arun.token, 'patch', `/visits/${one.id}`, 404, { purpose: 'x' });

    await visit(priya.token, { userId: arun.id }, 403);
    await visit(crm.owner.token, { userId: meera.id }, 400);
    await visit(priya.token, { onDay: '2027-02-30' }, 400);
    await call(priya.token, 'post', '/visits', 400, { onDay: dayText(0) });
    const hidden = await crm.lead(crm.owner.token, { name: 'Of The Boss' });
    await visit(priya.token, { leadId: hidden.id }, 404);
    const sent = await visit(crm.owner.token, { leadId: hidden.id, userId: arun.id });
    // Whoever goes there has to know whom to ask for, also without the lead.
    expect(await find(arun.token, sent.id)).toMatchObject({ about: { kind: 'lead', id: null, name: 'Of The Boss' }, mine: true });
    expect(await find(priya.token, sent.id)).toBeUndefined();
    await call(priya.token, 'delete', `/visits/${three.id}`);
    expect(await call(priya.token, 'get', `/visits?leadId=${hidden.id}`)).toEqual([]);
  });

  it('check-in and check-out keep the time and the place once, move the lead and make the next task', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token, { name: 'At Home' });
    const made = await visit(priya.token, { leadId: lead.id, onDay: dayText(2) });
    const at = (path: string, body: Json, status = 200, as = priya.token) => call(as, 'post', `/visits/${made.id}/${path}`, status, body);
    await at('check-out', {}, 400);
    await at('check-in', { place: { latitude: 200, longitude: 0, accuracy: 1 } }, 400);
    await at('check-in', { at: new Date(Date.now() - 20 * 3_600_000).toISOString() }, 400);
    await at('check-in', { place: PLACE }, 403, crm.owner.token);
    const first = await at('check-in', { place: PLACE });
    expect(first).toMatchObject({ onDay: dayText(0), checkedOutAt: null, places: { in: { latitude: 13.0827, longitude: 80.2707, accuracy: 12 }, out: null } });
    // The phone heard no answer and sends it again from somewhere else.
    expect(await at('check-in', { place: { ...PLACE, latitude: 1 } })).toMatchObject({ checkedInAt: first.checkedInAt, places: { in: { latitude: 13.0827 } } });
    await call(priya.token, 'delete', `/visits/${made.id}`, 400);
    const task = { title: 'Send the price', dueAt: new Date(Date.now() + 86_400_000).toISOString() };
    for (let i = 0; i < 2; i += 1) expect(await at('check-out', { met: true, outcome: 'Wants teak', task })).toMatchObject({ outcome: 'Wants teak', places: { out: null } });
    expect((await call(priya.token, 'get', `/tasks?of=all&leadId=${lead.id}`)).items.map((one: Json) => one.title)).toEqual(['Send the price']);
    const now = await call(priya.token, 'get', `/leads/${lead.id}`);
    expect(now.timeline.filter((one: Json) => one.type === 'VISIT')).toEqual([expect.objectContaining({ data: { met: true, outcome: 'Wants teak' } })]);
    expect(now.timeline.find((one: Json) => one.type === 'STATUS' && one.toStatusKey === 'contacted')).toMatchObject({ rule: 'A visit took place' });
  });

  it('a place is seen by the person and the managers of the shop only, and is removed after the days in the setup', async () => {
    if (!E2E_DB_ENABLED) return;
    const made = await visit(priya.token);
    await call(priya.token, 'post', `/visits/${made.id}/check-in`, 200, { place: PLACE });
    await call(priya.token, 'post', `/visits/${made.id}/check-out`, 200, { place: PLACE });
    expect((await find(crm.owner.token, made.id)).places).toMatchObject({ in: { accuracy: 12 }, out: { accuracy: 12 } });
    // Her team leader sees the visit and not where she was. Nor does anybody through "everybody sees all leads".
    expect(await find(lena.token, made.id)).toMatchObject({ who: { id: priya.id }, places: null });
    await crm.publish({ shopSeesAll: true });
    expect(await find(arun.token, made.id)).toMatchObject({ places: null });
    await crm.publish({ shopSeesAll: false });
    expect(await find(arun.token, made.id)).toBeUndefined();
    expect(await find(meera.token, made.id)).toBeUndefined();

    const places = app.get(VisitPlaces, { strict: false });
    const count = () => db(() => crm.prisma.crmVisitPlace.count({ where: { visitId: made.id } }));
    await places.cleanUp(new Date(Date.now() + 89 * 86_400_000));
    expect(await count()).toBe(2);
    await crm.publish({ visits: { keepPlaceDays: 30 }, features: { ...features, visits: false } });
    await places.cleanUp(new Date(Date.now() + 31 * 86_400_000));
    expect(await count()).toBe(0);
    await call(priya.token, 'get', '/visits', 403);
    await crm.publish({ visits: { keepPlaceDays: 90 }, features });
    expect(await find(priya.token, made.id)).toMatchObject({ checkedInAt: expect.any(String), places: { in: null, out: null } });
  });

  it('another system gets the visits without where people were', async () => {
    if (!E2E_DB_ENABLED) return;
    const made = await visit(crm.owner.token, { contactId: (await crm.lead(crm.owner.token)).contactId });
    await call(crm.owner.token, 'post', `/visits/${made.id}/check-in`, 200, { place: PLACE });
    const user = (await db(async () => resolveRequestUser(crm.prisma, await crm.prisma.user.findUniqueOrThrow({ where: { id: crm.owner.user.id }, include: { role: true } }), crm.owner.companyId)))!;
    const visits = app.get(VisitsService, { strict: false });
    const places = async (more: object) => (await db(() => visits.list({ ...user, ...more } as never, { of: 'all' }))).find((one) => one.id === made.id)!.places;
    expect(await places({})).toMatchObject({ in: { accuracy: 12 } });
    for (const more of [{ apiKeyId: 'k' }, { supportSessionId: 's' }]) expect(await places(more)).toBeNull();
  });

  it('a customer who is no lead can be visited too', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id } = await crm.call(crm.owner.token, 'post', '/customers', 201, { customerName: 'Old Customer', shopId: crm.shopA, phone: '9811100022' });
    const made = await visit(priya.token, { customerId: id });
    expect(made).toMatchObject({ about: { kind: 'customer', id, name: 'Old Customer' }, shop: { id: crm.shopA } });
    await visit(meera.token, { customerId: id }, 404);

    // Who leads the team sees the visit, and the customer only with the right to see customers.
    expect((await find(lena.token, made.id)).about).toMatchObject({ name: 'Old Customer' });
    await crm.prisma.systemSetting.create({ data: { key: rolePermissionsKey(crm.owner.companyId), value: { SALES: ['crm_lead:read', 'crm_lead:write'] } } });
    expect(await find(lena.token, made.id)).toMatchObject({ purpose: 'Show the samples', about: null });
    expect((await find(priya.token, made.id)).about).toMatchObject({ name: 'Old Customer' });
  });
});
