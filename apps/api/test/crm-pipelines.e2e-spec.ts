import type { INestApplication } from '@nestjs/common';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { AutomationTriggers } from '../src/modules/crm/automations/automation-triggers.service';
import { STARTER_SETUP, type CrmSetup } from '../src/modules/crm/setup/crm-setup.schema';
import { CrmSetupService } from '../src/modules/crm/setup/crm-setup.service';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { setModule } from './helpers/module-config';

type Stage = CrmSetup['pipelines'][number]['stages'][number];

/** CRM round 2, step 3 (#1173): the owner changes the sales stages. No deal is ever lost or out of sight, and everything can be taken back. */
describe('CRM pipelines changed by the owner (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    priya = await crm.person('Priya');
  });
  afterAll(async () => { if (app) await app.close(); });

  const inCompany = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const setup = async (): Promise<{ version: number; document: CrmSetup }> => crm.call(crm.owner.token, 'get', '/crm/setup', 200);
  const change = async (changes: Json, status = 200) => crm.call(crm.owner.token, 'patch', '/crm/setup', status, { version: (await setup()).version, changes });
  const stages = async (edit: (stages: Stage[]) => Stage[], status = 200) => change({ pipelines: (await setup()).document.pipelines.map((one) => (one.key === 'sales' ? { ...one, stages: edit(one.stages) } : one)) }, status);
  const merge = async (from: string, into: string, status = 200, token = crm.owner.token) => crm.call(token, 'post', '/crm/setup/merge-stage', status, { version: (await setup()).version, pipelineKey: 'sales', from, into });
  const back = async (to: number, status = 200) => crm.call(crm.owner.token, 'post', '/crm/setup/go-back', status, { version: (await setup()).version, to });
  const deal = async (stageKey = 'new', more: Json = {}) => {
    const made = await crm.call(priya.token, 'post', `/crm/leads/${(await crm.lead(priya.token)).id}/deals`, 201, { value: 1000, ...more });
    return stageKey === 'new' ? made : move(made.id, stageKey);
  };
  const move = (id: string, stageKey: string, more: Json = {}) => crm.call(priya.token, 'post', `/crm/deals/${id}/stage`, 200, { stageKey, ...more });
  const read = (id: string) => crm.call(priya.token, 'get', `/crm/deals/${id}`, 200);
  const onBoard = async () => Object.fromEntries((await crm.call(priya.token, 'get', '/crm/deals/board', 200)).stages.map((one: Json) => [one.key, one.count]));

  it('adds, renames, reorders and weighs stages, and only the owner does', async () => {
    if (!E2E_DB_ENABLED) return;
    const visit: Stage = { key: 'visit', name: 'Showroom visit', kind: 'OPEN', chance: 25, active: true, needs: { value: false, expectedOn: false, products: false, quotation: false, approval: false } };
    await stages((all) => [all[0]!, visit, ...all.slice(1).map((one) => (one.key === 'quoted' ? { ...one, name: 'Offer sent', chance: 55 } : one))]);
    expect((await crm.call(priya.token, 'get', '/crm/deals/board', 200)).stages.map((one: Json) => [one.name, one.chance])).toEqual([['New', 10], ['Showroom visit', 25], ['Offer sent', 55], ['Negotiation', 70], ['Won', 100], ['Lost', 0]]);
    await change({ lostReasons: [...STARTER_SETUP.lostReasons, { key: 'too_far', name: 'Too far away', active: true }] });
    // A stage is switched off, never removed, and keeps what it means.
    await stages((all) => all.filter((one) => one.key !== 'visit'), 400);
    await stages((all) => all.map((one) => (one.key === 'visit' ? { ...one, kind: 'WON', chance: 100 } : one)), 400);
    await stages((all) => all.map((one) => (one.key === 'won' ? { ...one, active: false } : one)), 400);
    const { version, document } = await setup();
    await crm.call(priya.token, 'patch', '/crm/setup', 403, { version, changes: { pipelines: document.pipelines } });
    await crm.call(priya.token, 'get', '/crm/setup/versions', 403);
    await crm.call(priya.token, 'post', '/crm/setup/go-back', 403, { version, to: 0 });
    await merge('visit', 'quoted', 403, priya.token);
  });

  it('does not switch a stage off from under its deals, but merges it, with one line for each deal', async () => {
    if (!E2E_DB_ENABLED) return;
    const [one, two] = [await deal('quoted'), await deal('quoted')];
    const deleted = await deal('quoted');
    await crm.call(crm.owner.token, 'delete', `/crm/deals/${deleted.id}`, 200);
    const refused = await stages((all) => all.map((stage) => (stage.key === 'quoted' ? { ...stage, active: false } : stage)), 409);
    expect(refused).toMatchObject({ code: 'STAGE_HAS_DEALS', message: expect.stringContaining('2 deals stand in "Offer sent"') });
    // Nothing starts from a merge, not even what waits for exactly this stage.
    const live = await setup();
    await crm.publish({ features: { ...live.document.features, automations: true }, automations: [{ key: 'stage', name: 'On negotiation', active: true, trigger: { type: 'deal_stage', to: 'quoted' }, when: [], steps: [{ kind: 'do', action: 'label', label: 'moved' }], activeSince: null }] });
    const funnel = async () => (await crm.call(crm.owner.token, 'get', '/crm/reports/funnel', 200)).rows.map((row: Json) => [row.key, row.values.reached]);
    const reached = await funnel();

    const before = (await setup()).version;
    expect(await merge('quoted', 'negotiation')).toEqual({ version: before + 1, moved: 3 });
    const moved = await read(one.id);
    expect(moved).toMatchObject({ stageKey: 'negotiation', stageAt: one.stageAt });
    expect(moved.events.at(-1)).toMatchObject({ type: 'MERGED', fromStageKey: 'quoted', stageName: 'Negotiation', data: { from: 'Offer sent', to: 'Negotiation' } });
    expect(moved.events.filter((event: Json) => event.type === 'MERGED')).toHaveLength(1);
    expect(await onBoard()).toEqual({ new: 0, visit: 0, negotiation: 2, won: 0, lost: 0 });
    expect(await funnel()).toEqual(reached);
    expect((await setup()).document.automations[0]!.trigger.to).toBe('negotiation');
    await app.get(AutomationTriggers, { strict: false }).company(crm.owner.companyId);
    expect(await inCompany(() => crm.prisma.crmAutomationRun.count({ where: { companyId: crm.owner.companyId } }))).toBe(0);
    // Out of the Bin it comes to where the others are.
    await crm.call(crm.owner.token, 'post', `/crm/deals/${deleted.id}/restore`, 200);
    expect((await read(deleted.id)).stageKey).toBe('negotiation');

    // Taken back: the deals nobody touched return, the one that went on stays where it is.
    await move(two.id, 'new');
    const versions = await crm.call(crm.owner.token, 'get', '/crm/setup/versions', 200);
    expect(versions[0]).toMatchObject({ version: before + 1, reason: '"Offer sent" merged into "Negotiation"' });
    expect(await back(before)).toEqual({ version: before + 2, moved: 2 });
    expect([(await read(one.id)).stageKey, (await read(two.id)).stageKey, (await read(deleted.id)).stageKey]).toEqual(['quoted', 'new', 'quoted']);
    expect((await read(one.id)).events.at(-1)).toMatchObject({ type: 'MERGED', data: { back: true, to: 'Offer sent' } });
  });

  it('takes an approval back that would only move a deal to where the merge put it', async () => {
    if (!E2E_DB_ENABLED) return;
    await setModule(app, crm.owner, 'approvals', true);
    const mohan = await crm.person('Mohan');
    await change({ dealRules: [{ by: 'amount', from: 1, stages: ['sales:negotiation'], approverIds: [mohan.id] }] });
    const waiting = await deal('quoted');
    expect((await move(waiting.id, 'negotiation')).approval).toMatchObject({ stageKey: 'negotiation' });
    const before = (await setup()).version;
    await merge('quoted', 'negotiation');
    const now = await read(waiting.id);
    expect(now).toMatchObject({ stageKey: 'negotiation', approval: null, stageAt: waiting.stageAt });
    expect(now.events.filter((event: Json) => event.type === 'STAGE')).toHaveLength(1);
    expect(await crm.prisma.approvalRequest.count({ where: { referenceId: waiting.id, status: 'PENDING' } })).toBe(0);
    await back(before);
    expect((await read(waiting.id)).stageKey).toBe('quoted');
    await change({ dealRules: [] });
  });

  it('merges only what means the same, and keeps when and why a deal was lost', async () => {
    if (!E2E_DB_ENABLED) return;
    await merge('quoted', 'won', 400);
    await merge('quoted', 'quoted', 400);
    await merge('nowhere', 'quoted', 400);
    await stages((all) => [...all, { ...all.find((one) => one.key === 'lost')!, key: 'silent', name: 'No answer' }]);
    const gone = await deal('new');
    const lost = await move(gone.id, 'silent', { lostReason: 'price', lostNote: 'Wanted it for less' });
    await merge('silent', 'lost');
    expect(await read(gone.id)).toMatchObject({ stageKey: 'lost', lostReason: 'price', lostNote: 'Wanted it for less', closedAt: lost.closedAt });
    // Somebody else published in between.
    const { version } = await setup();
    await crm.call(crm.owner.token, 'post', '/crm/setup/merge-stage', 409, { version: version - 1, pipelineKey: 'sales', from: 'visit', into: 'quoted' });
  });

  it('does not switch a pipeline off while deals are open in it', async () => {
    if (!E2E_DB_ENABLED) return;
    const first = (await setup()).document.pipelines[0]!;
    await change({ pipelines: [first, { ...first, key: 'export', name: 'Export' }] });
    const abroad = await deal('new', { pipelineKey: 'export' });
    const off = async (status: number) => change({ pipelines: (await setup()).document.pipelines.map((one) => (one.key === 'export' ? { ...one, active: false } : one)) }, status);
    expect(await off(409)).toMatchObject({ code: 'PIPELINE_HAS_DEALS' });
    await move(abroad.id, 'lost', { lostReason: 'price' });
    await off(200);
  });

  it('goes back only in the parts the owner may change', async () => {
    if (!E2E_DB_ENABLED) return;
    const before = await setup();
    await crm.publish({ shopSeesAll: true, whatsapp: { ...before.document.whatsapp, campaignsADay: 900 } });
    await change({ lostReasons: before.document.lostReasons.map((one) => (one.key === 'price' ? { ...one, name: 'Too dear' } : one)) });
    await back(before.version);
    const now = await setup();
    expect(now.document).toMatchObject({ shopSeesAll: true, whatsapp: { campaignsADay: 900 } });
    expect(now.document.lostReasons.find((one) => one.key === 'price')!.name).toBe('Price too high');
    await back(now.version, 400);
    await back(9999, 400);
    await crm.publish({ ownerMay: [] });
    await back(before.version, 403);
    await merge('visit', 'quoted', 403);
  });

  it('changes automations with conditions and choices, but none that calls another system', async () => {
    if (!E2E_DB_ENABLED) return;
    const own = await crmCompany(app);
    const step = { kind: 'do' as const, action: 'label' as const, label: 'x' };
    const out = { key: 'out', name: 'Tell the other system', active: false, trigger: { type: 'lead_created' as const, to: '' }, when: [], steps: [{ kind: 'do' as const, action: 'webhook' as const, connection: 'sheet', path: '' }], activeSince: null };
    const { version: first } = await own.publish({ automations: [out] });
    const set = async (automations: Json[], status = 200) => own.call(own.owner.token, 'patch', '/crm/setup', status, { version: (await own.call(own.owner.token, 'get', '/crm/setup', 200)).version, changes: { automations } });
    const mine = { ...out, key: 'mine', name: 'Mine', active: true, trigger: { type: 'deal_stage', to: 'won' }, when: [{ field: 'city', is: 'equals', value: 'Salem' }, { field: 'budget', is: 'at_least', value: '100' }], steps: [{ kind: 'if', all: [{ field: 'replied', is: 'equals', value: 'yes' }], then: [step], otherwise: [{ kind: 'do', action: 'points', points: 5 }] }] };
    await set([out, mine]);
    expect((await set([out, mine, { ...out, key: 'another' }], 403)).message).toMatch(/calls another system/);
    await set([{ ...out, steps: [step] }, mine], 403);
    await set([mine], 403);
    // Back to before hers: what SoftDigit made stays as it is.
    await own.call(own.owner.token, 'post', '/crm/setup/go-back', 200, { version: (await own.call(own.owner.token, 'get', '/crm/setup', 200)).version, to: first });
    expect((await own.call(own.owner.token, 'get', '/crm/setup', 200)).document.automations.map((one: Json) => one.key)).toEqual(['out']);
  });

  it('SoftDigit going back puts merged deals back too', async () => {
    if (!E2E_DB_ENABLED) return;
    const own = await crmCompany(app);
    const made = await own.call(own.owner.token, 'post', `/crm/leads/${(await own.lead(own.owner.token)).id}/deals`, 201, {});
    await own.call(own.owner.token, 'post', `/crm/deals/${made.id}/stage`, 200, { stageKey: 'quoted' });
    await own.call(own.owner.token, 'post', '/crm/setup/merge-stage', 200, { version: 0, pipelineKey: 'sales', from: 'quoted', into: 'negotiation' });
    await TenantContext.run({ companyId: own.owner.companyId, inRLSTx: false, systemAccess: false }, () => app.get(CrmSetupService, { strict: false }).goBack(own.owner.companyId, 0, 'It was wrong', own.owner.user.id));
    expect((await own.call(own.owner.token, 'get', `/crm/deals/${made.id}`, 200)).stageKey).toBe('quoted');
  });
});
