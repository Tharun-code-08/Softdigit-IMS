import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { STARTER_SETUP, type CrmSetup } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { setModule } from './helpers/module-config';

const on = { ...STARTER_SETUP.features, deals: true };
type Rule = CrmSetup['dealRules'][number];

/**
 * CRM round 2, step 3 (#1173): a deal above a limit, or far below the normal price, is won only after one or two people
 * said yes. Through the screens, an API key, a list and after a change alike. A move by automation or in a batch does not
 * exist: the last test says so, and fails when somebody adds one without the rule.
 */
describe('approval of deals by rule (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let mohan: Person;
  let arun: Person;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    await setModule(app, crm.owner, 'approvals', true);
    await setModule(app, crm.owner, 'api-access', true);
    [priya, arun] = [await crm.person('Priya'), await crm.person('Arun')];
    mohan = await crm.person('Mohan', crm.shopA, RoleName.INVENTORY_MANAGER);
    await inCompany(() => crm.prisma.product.update({ where: { id: crm.owner.productId }, data: { sellingPrice: 100 } }));
  });
  afterAll(async () => { if (app) await app.close(); });

  const inCompany = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const rule = (by: Rule['by'], from: number, ...approverIds: string[]): Rule => ({ by, from, stages: [], approverIds });
  const rules = (...dealRules: Rule[]) => crm.publish({ features: on, dealRules });
  const deal = async (body: Json) => crm.call(priya.token, 'post', `/crm/leads/${(await crm.lead(priya.token)).id}/deals`, 201, body);
  const win = (id: string, status = 200, token = priya.token) => crm.call(token, 'post', `/crm/deals/${id}/stage`, status, { stageKey: 'won' });
  const change = (id: string, body: Json, status = 200, token = priya.token) => crm.call(token, 'patch', `/crm/deals/${id}`, status, body);
  const read = (id: string) => crm.call(crm.owner.token, 'get', `/crm/deals/${id}`, 200);
  const waiting = (id: string) => inCompany(() => crm.prisma.approvalRequest.findFirst({ where: { referenceId: id, status: 'PENDING' } }));
  const decide = async (id: string, token: string, how: 'approve' | 'reject', status = 200) => crm.call(token, 'post', `/approvals/${(await waiting(id))!.id}/${how}`, status, how === 'reject' ? { rejectionReason: 'Too low' } : {});
  const items = (quantity: number, price: number | null) => ({ items: [{ productId: crm.owner.productId, quantity, price }] });

  it('lets a small deal be won, and asks two people one after the other for a large one', async () => {
    if (!E2E_DB_ENABLED) return;
    await rules(rule('amount', 100_000, mohan.id, crm.owner.user.id));
    expect((await win((await deal({ value: 99_999 })).id)).stageKind).toBe('WON');

    const { id } = await deal({ value: 100_000 });
    expect(await win(id)).toMatchObject({ stageKey: 'new', approval: { stageKey: 'won', approver: 'Mohan', mine: false, then: [expect.any(String)] } });
    expect((await win(id, 409)).code).toBe('WAITING_APPROVAL');
    expect(await waiting(id)).toMatchObject({ assignedTo: mohan.id, requestedBy: priya.id });
    // The second one cannot go first.
    await decide(id, crm.owner.token, 'approve', 400);
    await decide(id, mohan.token, 'approve');
    expect(await read(id)).toMatchObject({ stageKind: 'OPEN', approval: { mine: true, then: [] } });
    // Still in the name of whoever asked.
    expect(await waiting(id)).toMatchObject({ assignedTo: crm.owner.user.id, requestedBy: priya.id });
    await decide(id, crm.owner.token, 'approve');
    const won = await read(id);
    expect(won).toMatchObject({ stageKind: 'WON', approval: null });
    expect(won.events.filter((one: Json) => one.type === 'APPROVAL').map((one: Json) => one.data.state)).toEqual(['asked', 'agreed']);

    // A no of the second ends it, and the next try starts from the beginning.
    const other = await deal({ value: 200_000 });
    await win(other.id);
    await decide(other.id, mohan.token, 'approve');
    await decide(other.id, crm.owner.token, 'reject');
    expect(await read(other.id)).toMatchObject({ stageKind: 'OPEN', approval: null });
    await win(other.id);
    expect(await waiting(other.id)).toMatchObject({ assignedTo: mohan.id });
  });

  it('counts the one who moves it as having said yes, and still asks the other', async () => {
    if (!E2E_DB_ENABLED) return;
    await rules(rule('amount', 1000, mohan.id, crm.owner.user.id));
    const { id } = await deal({ value: 5000 });
    expect((await win(id, 200, crm.owner.token)).approval).toMatchObject({ approver: 'Mohan', then: [] });
    await decide(id, mohan.token, 'approve');
    expect((await read(id)).stageKind).toBe('WON');
  });

  it('asks everybody of every rule that fits, and by the discount', async () => {
    if (!E2E_DB_ENABLED) return;
    await rules(rule('amount', 1000, mohan.id), rule('discount', 10, crm.owner.user.id));
    // 2 × 95 for 2 × 100: five percent.
    expect((await win((await deal(items(2, 95))).id)).stageKind).toBe('WON');
    const cut = await deal(items(2, 90));
    expect((await win(cut.id)).approval).toMatchObject({ mine: false, then: [] });
    expect(await waiting(cut.id)).toMatchObject({ assignedTo: crm.owner.user.id, description: expect.stringContaining('10% below the normal price') });
    // Full prices, but less agreed for all of it; and a total with tax in it hides nothing.
    expect((await win((await deal({ ...items(2, 100), value: 150 })).id)).approval).not.toBeNull();
    expect((await win((await deal({ ...items(2, 80), value: 199 })).id)).approval).not.toBeNull();
    const both = await deal(items(20, 80));
    expect((await win(both.id)).approval).toMatchObject({ approver: 'Mohan', then: [expect.any(String)] });
  });

  it('cannot be passed with a worth that is not said, or said later', async () => {
    if (!E2E_DB_ENABLED) return;
    await rules(rule('amount', 1000, crm.owner.user.id));
    const silent = await deal({});
    expect(await win(silent.id, 409)).toMatchObject({ code: 'STAGE_NEEDS', details: { needs: ['value'] } });
    const small = await deal({ value: 10 });
    await win(small.id);
    expect((await change(small.id, { value: 5000 }, 409)).code).toBe('NEEDS_APPROVAL');
    expect((await read(small.id)).value).toBe('10');
    await change(small.id, { value: 900, title: 'A little more' });
    await change(small.id, { value: 5000 }, 200, crm.owner.token);

    // Changed after it was asked: the yes would be for another deal.
    const asked = await deal({ value: 2000 });
    await win(asked.id);
    await change(asked.id, { value: 1500 });
    expect(await waiting(asked.id)).not.toBeNull();
    const more = await change(asked.id, { value: 90_000 });
    expect(more.approval).toBeNull();
    expect(more.events.at(-1)).toMatchObject({ type: 'APPROVAL', data: { state: 'dropped' } });
    expect(await waiting(asked.id)).toBeNull();
    // Once agreed to, a won deal does not grow either.
    await win(asked.id);
    await decide(asked.id, crm.owner.token, 'approve');
    await change(asked.id, { value: 95_000 }, 409);
  });

  it('holds for an API key, also one of the approver', async () => {
    if (!E2E_DB_ENABLED) return;
    await rules(rule('amount', 1000, crm.owner.user.id));
    const { key } = await crm.call(crm.owner.token, 'post', '/api-access/keys', 201, { name: 'Sync', permissions: ['crm_lead:read', 'crm_lead:write', 'crm_lead:company', 'crm_lead:manage'] });
    const { id } = await deal({ value: 5000 });
    expect((await win(id, 200, key)).stageKind).toBe('OPEN');
    expect(await waiting(id)).toMatchObject({ assignedTo: crm.owner.user.id });
    const small = await deal({ value: 10 });
    await win(small.id, 200, key);
    expect((await change(small.id, { value: 5000 }, 409, key)).code).toBe('NEEDS_APPROVAL');
    // The approver in person just wins it.
    expect((await win(id, 200, crm.owner.token)).stageKind).toBe('WON');
  });

  it('is not passed on to somebody who may not decide it', async () => {
    if (!E2E_DB_ENABLED) return;
    await rules(rule('amount', 1000, mohan.id, crm.owner.user.id));
    const { id } = await deal({ value: 5000 });
    await win(id);
    const pass = async (to: string, status: number) => crm.call(priya.token, 'post', `/approvals/${(await waiting(id))!.id}/reassign`, status, { assignedTo: to });
    expect((await pass(arun.id, 400)).message).toMatch(/Only somebody your approval rules name for such a deal/);
    expect((await pass(crm.owner.user.id, 400)).message).toMatch(/asked next anyway/);
    expect((await crm.call(mohan.token, 'get', `/approvals/${(await waiting(id))!.id}/assignees`, 200)).map((one: Json) => one.name)).not.toContain('Arun');
    await decide(id, mohan.token, 'approve');
    expect((await pass(mohan.id, 400)).message).toMatch(/approved it already/);
  });

  it('is not passed on to somebody whom only another rule names', async () => {
    if (!E2E_DB_ENABLED) return;
    // Arun decides about discounts, and the owner about large deals: this one is large, at full price.
    await rules(rule('discount', 10, arun.id), rule('amount', 1000, crm.owner.user.id));
    const { id } = await deal({ ...items(50, 100) });
    await win(id);
    const request = (await waiting(id))!.id;
    for (const to of [arun.id, mohan.id]) expect((await crm.call(priya.token, 'post', `/approvals/${request}/reassign`, 400, { assignedTo: to })).message).toMatch(/for such a deal/);
    expect((await read(id)).stageKind).toBe('OPEN');
  });

  it('holds before a stage that is named, and for a list', async () => {
    if (!E2E_DB_ENABLED) return;
    await rules({ ...rule('amount', 1000, mohan.id), stages: ['sales:negotiation'] });
    const { id } = await deal({ value: 5000 });
    expect((await win(id)).stageKind).toBe('WON');
    const other = await deal({ value: 5000 });
    const go = (stageKey: string) => crm.call(priya.token, 'post', `/crm/deals/${other.id}/stage`, 200, { stageKey });
    expect((await go('quoted')).stageKey).toBe('quoted');
    expect((await go('negotiation')).approval).toMatchObject({ stageKey: 'negotiation' });
    const csv = Buffer.from('Name,Phone,Need,Worth,Stage\n"Listed","9822200071","Tables","5000","Negotiation"');
    const read = await crm.send(crm.owner.token, 'post', '/crm/imports/read').field('what', 'deals').attach('file', csv, 'deals.csv');
    const { columns } = read.body.data ?? read.body;
    const checked = await crm.send(crm.owner.token, 'post', '/crm/imports/check').field('what', 'deals').field('columns', JSON.stringify(columns)).field('shopId', crm.shopA).attach('file', csv, 'deals.csv');
    expect((checked.body.data ?? checked.body).problems[0].problem).toMatch(/cannot be reached by a list/);
  });

  it('keeps the single approver of a stage as it was, beside the rules', async () => {
    if (!E2E_DB_ENABLED) return;
    const pipeline = STARTER_SETUP.pipelines[0]!;
    const asking = [{ ...pipeline, stages: pipeline.stages.map((one) => (one.key === 'won' ? { ...one, needs: { ...one.needs, approval: true } } : one)) }];
    await crm.publish({ features: on, pipelines: asking, dealApproverId: crm.owner.user.id, dealRules: [rule('amount', 1000, mohan.id)] });
    const small = await deal({ value: 10 });
    expect((await win(small.id)).approval).toMatchObject({ then: [] });
    expect(await waiting(small.id)).toMatchObject({ assignedTo: crm.owner.user.id });
    const large = await deal({ value: 5000 });
    expect((await win(large.id)).approval).toMatchObject({ approver: 'Mohan', then: [expect.any(String)] });
    await crm.publish({ features: on, pipelines: [pipeline], dealApproverId: null, dealRules: [] });
  });

  it('is set by the owner, for people of the company and with Approvals on', async () => {
    if (!E2E_DB_ENABLED) return;
    const set = async (dealRules: Json[], status: number, token = crm.owner.token) => crm.call(token, 'patch', '/crm/setup', status, { version: (await crm.call(crm.owner.token, 'get', '/crm/setup', 200)).version, changes: { dealRules } });
    await set([rule('amount', 1000, mohan.id)], 403, priya.token);
    const other = await crmCompany(app);
    await set([rule('amount', 1000, other.owner.user.id)], 400);
    await set([rule('amount', 1000, mohan.id)], 200);
    await setModule(app, crm.owner, 'approvals', false);
    expect((await set([rule('amount', 2000, mohan.id)], 400)).message).toMatch(/Switch Approvals on/);
    await setModule(app, crm.owner, 'approvals', true);
  });
});
