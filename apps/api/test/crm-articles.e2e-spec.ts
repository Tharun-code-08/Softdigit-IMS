import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

/** Help articles for staff (#1175). */
describe('help articles (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  jest.setTimeout(240_000);

  const features = { ...STARTER_SETUP.features, articles: true };
  const call = (who: { token: string }, method: 'get' | 'post' | 'put' | 'delete', path: string, status: number, body?: Json) => crm.call(who.token, method, `/crm/articles${path}`, status, body);
  const titles = async (query = '') => (await call(priya, 'get', query, 200)).items.map((one: Json) => one.title);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    priya = await crm.person('Priya');
    await crm.publish({ features });
  });
  afterAll(async () => { if (app) await app.close(); });

  it('are written by managers, and found by everybody who answers', async () => {
    if (!E2E_DB_ENABLED) return;
    const chairs = await call(crm.owner, 'post', '', 201, { title: 'Chair warranty', body: 'Two years on the frame.', labels: ['Warranty', ' Warranty ', ''] });
    expect(chairs).toMatchObject({ labels: ['Warranty'] });
    await call(crm.owner, 'post', '', 201, { title: 'Delivery', body: 'We deliver chairs in the town.', labels: ['Delivery'] });
    expect(await titles()).toEqual(['Chair warranty', 'Delivery']);
    expect(await titles('?q=CHAIR')).toEqual(['Chair warranty', 'Delivery']);
    expect(await titles('?q=frame%20chair')).toEqual(['Chair warranty']);
    expect(await titles('?q=100%25')).toEqual([]);
    expect(await titles('?label=Delivery')).toEqual(['Delivery']);
    expect((await call(priya, 'get', '', 200)).labels).toEqual(['Delivery', 'Warranty']);

    const body = { title: 'Chair warranty', body: 'Three years.', labels: [] };
    await call(priya, 'post', '', 403, body);
    await call(priya, 'put', `/${chairs.id}`, 403, body);
    await call(priya, 'delete', `/${chairs.id}`, 403);
    await call(crm.owner, 'post', '', 400, { ...body, title: ' ' });
    await call(crm.owner, 'post', '', 400, { ...body, body: 'x'.repeat(4001) });
    expect(await call(crm.owner, 'put', `/${chairs.id}`, 200, body)).toMatchObject({ body: 'Three years.', labels: [] });
    await call(crm.owner, 'put', `/${randomUUID()}`, 404, body);
  });

  it('stay with their company, and are shut while they are switched off', async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await crmCompany(app);
    await other.publish({ features });
    const theirs = await other.call(other.owner.token, 'post', '/crm/articles', 201, { title: 'Not yours', body: 'x', labels: ['Theirs'] });
    expect(await titles('?q=yours')).toEqual([]);
    expect((await call(priya, 'get', '', 200)).labels).not.toContain('Theirs');
    await call(crm.owner, 'put', `/${theirs.id}`, 404, { title: 'Mine', body: 'x', labels: [] });
    await call(crm.owner, 'delete', `/${theirs.id}`, 404);
    await crm.publish({ features: { ...features, articles: false } });
    expect(await call(priya, 'get', '', 403)).toMatchObject({ code: 'CRM_FEATURE_OFF' });
  });
});
