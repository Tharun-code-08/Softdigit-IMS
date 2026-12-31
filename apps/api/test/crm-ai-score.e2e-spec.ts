import { randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { AI_PROVIDER } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import type { AiConversationRequest, AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import type { Automation, TriggerType } from '../src/modules/crm/automations/automation.schema';
import { AutomationTriggers } from '../src/modules/crm/automations/automation-triggers.service';
import { CRM_AI_QUEUE } from '../src/modules/crm-ai/judge.jobs';
import { CrmJudgeService } from '../src/modules/crm-ai/judge.service';
import { IntakeService } from '../src/modules/crm/forms/intake.service';
import { STARTER_SETUP, type CrmSetup } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

describe('CRM AI scoring of leads (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let other: CrmCompany;
  let asked: AiConversationRequest[] = [];
  /** What the stand-in model says next; a function so that a test can make it fail. */
  let says: () => string;
  const read = (more: Json = {}) => () => JSON.stringify({ signals: { saidNeed: true, saidBudget: true, soon: true }, mistake: false, junk: false, detailsDoNotFit: false, reason: 'Wants chairs this week', facts: { need: 'chairs', budget: '50000', when: 'this week' }, ...more });
  const on = { ...STARTER_SETUP.features, forms: true, aiScore: true };

  const inCompany = <T>(company: CrmCompany, work: () => Promise<T>) => TenantContext.run({ companyId: company.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const digits = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
  const forms = new Map<CrmCompany, string>();

  /** A lead that arrived by itself, as from another system. */
  async function arrived(company: CrmCompany, message = 'I need 20 chairs') {
    let formId = forms.get(company);
    if (!formId) {
      formId = (await company.call(company.owner.token, 'post', '/crm/forms', 201, { name: `AI ${randomUUID().slice(0, 6)}`, shopId: company.shopA, active: false, content: { title: 'Ask us' } })).id as string;
      forms.set(company, formId);
    }
    const phone = digits();
    const form = await inCompany(company, () => company.prisma.crmForm.findUniqueOrThrow({ where: { id: formId } }));
    const intake = app.get(IntakeService, { strict: false });
    await inCompany(company, () => intake.keep({ form, via: 'HOOK', externalId: randomUUID(), typed: { name: 'Asha Patel', phone: `+91${phone}`, email: null, city: null, message, answers: [], campaign: null, ticks: [], textVersion: null } }));
    for (let tries = 0; tries < 100; tries += 1) {
      await intake.sweep();
      const lead = await inCompany(company, () => company.prisma.crmLead.findFirst({ where: { companyId: company.owner.companyId, contact: { phone: `+91${phone}` } } }));
      if (lead) return lead.id;
      await new Promise((done) => setTimeout(done, 100));
    }
    throw new Error('No lead was made');
  }
  /** The judge's turn, three minutes from now. Its own worker may hold a lead: again until it is free. */
  const judge = async () => {
    await app.get(CrmJudgeService, { strict: false }).sweep(new Date(Date.now() + 180_000));
  };
  const detail = (company: CrmCompany, id: string) => company.call(company.owner.token, 'get', `/crm/leads/${id}`, 200);
  const listed = async (company: CrmCompany, query: string) => ((await company.call(company.owner.token, 'get', `/crm/leads?${query}`, 200)).items as Json[]).map((one) => one.id as string);
  const runs = (company: CrmCompany, leadId: string) => inCompany(company, () => company.prisma.crmAiRun.findMany({ where: { companyId: company.owner.companyId, leadId } }));

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    // The test takes the judge's turns itself: its worker must not take a lead in between.
    await app.get<Queue>(getQueueToken(CRM_AI_QUEUE), { strict: false }).pause();
    const provider = app.get<AiProvider>(AI_PROVIDER, { strict: false });
    jest.spyOn(provider, 'isConfigured').mockReturnValue(true);
    jest.spyOn(provider, 'runConversation').mockImplementation(async (request) => {
      asked.push(request);
      const text = says();
      request.onUsage?.({ model: request.model, provider: 'fake', inputTokens: 300, outputTokens: 60, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, attempt: 1, round: 0, estimated: false });
      return { text, model: request.model } as never;
    });
    crm = await crmCompany(app);
    other = await crmCompany(app);
    await crm.publish({ features: on });
    await other.publish({ features: on });
  });
  afterAll(async () => {
    if (!app) return;
    await app.get<Queue>(getQueueToken(CRM_AI_QUEUE), { strict: false }).resume();
    await app.close();
  });
  beforeEach(() => {
    asked = [];
    says = read();
  });

  it('scores a lead that arrived, without touching its status', async () => {
    if (!E2E_DB_ENABLED) return;
    const id = await arrived(crm);
    await judge();
    expect(await detail(crm, id)).toMatchObject({ temperature: 'HOT', points: 65, marks: [], verify: null, statusKey: 'new', judgement: { reason: 'Wants chairs this week', facts: { need: 'chairs' } } });
    expect((await runs(crm, id)).map((run) => [run.kind, run.failed])).toEqual([['JUDGE', false]]);
    const usage = await inCompany(crm, () => crm.prisma.aiUsageLog.findMany({ where: { companyId: crm.owner.companyId, purpose: 'CRM' } }));
    expect(usage.length).toBeGreaterThan(0);
    expect(await listed(crm, 'temperature=HOT')).toContain(id);
    expect(asked[0]!.userMessage).toMatch(/"today":"\d{4}-\d{2}-\d{2}"/);
    // The stranger's name and number never go to the model.
    expect(asked.map((one) => `${one.system} ${one.userMessage}`).join(' ')).not.toMatch(/Asha|\+91/);
    expect(asked.every((one) => one.tools.length === 0)).toBe(true);
  });

  it('keeps what automations add apart, so that judging again does not wipe it', async () => {
    if (!E2E_DB_ENABLED) return;
    const points = (key: string, type: TriggerType, worth: number): Automation => ({ key, name: key, active: true, trigger: { type, to: '' }, when: [], steps: [{ kind: 'do', action: 'points', points: worth }], activeSince: null });
    await crm.publish({ features: { ...on, automations: true }, automations: [points('bonus', 'lead_created', 10), points('unheard', 'no_answer', -20)] });
    const sweep = async () => { for (let round = 0; round < 3; round += 1) await app.get(AutomationTriggers, { strict: false }).company(crm.owner.companyId, new Date(Date.now() + 1_000)); };
    try {
      const id = await arrived(crm);
      await sweep();
      expect(await detail(crm, id)).toMatchObject({ points: 10, addedPoints: 10, temperature: 'COLD', judgement: null });
      await judge();
      expect(await detail(crm, id)).toMatchObject({ points: 75, addedPoints: 10, temperature: 'HOT' });
      await crm.call(crm.owner.token, 'post', `/crm/leads/${id}/calls`, 200, { outcome: 'NO_ANSWER' });
      await sweep();
      expect(await detail(crm, id)).toMatchObject({ points: 55, addedPoints: -10, temperature: 'WARM' });
    } finally {
      await crm.publish({ features: on, automations: [] });
    }
  });

  it('puts a doubtful lead on Verify by call, where the caller says what it was', async () => {
    if (!E2E_DB_ENABLED) return;
    says = read({ mistake: true });
    const [interested, unheard] = [await arrived(crm), await arrived(crm)];
    await judge();
    expect(await listed(crm, 'verify=true')).toEqual(expect.arrayContaining([interested, unheard]));
    await crm.call(crm.owner.token, 'post', `/crm/leads/${interested}/verify`, 200, { result: 'INTERESTED' });
    await crm.call(crm.owner.token, 'post', `/crm/leads/${unheard}/verify`, 200, { result: 'NO_ANSWER' });
    expect(await detail(crm, interested)).toMatchObject({ verify: 'INTERESTED', marks: [], statusKey: 'contacted' });
    expect(await detail(crm, unheard)).toMatchObject({ verify: 'NO_ANSWER', marks: ['MISTAKE'], statusKey: 'attempting' });
    const open = await listed(crm, 'verify=true');
    expect(open).toContain(unheard);
    expect(open).not.toContain(interested);
    await crm.call(crm.owner.token, 'post', `/crm/leads/${interested}/verify`, 400, { result: 'INTERESTED' });
    await crm.call(crm.owner.token, 'post', `/crm/leads/${unheard}/verify`, 400, { result: 'NO_ANSWER', followUpAt: 'tomorrow' });
    await crm.call(crm.owner.token, 'post', `/crm/leads/${unheard}/verify`, 400, { result: 'TRY_AGAIN' });
    await crm.call(crm.owner.token, 'post', `/crm/leads/${unheard}/verify`, 200, { result: 'TRY_AGAIN', followUpAt: new Date(Date.now() + 86_400_000).toISOString() });
    expect(await detail(crm, unheard)).toMatchObject({ verify: 'TRY_AGAIN', statusKey: 'attempting' });
  });

  it('moves no status for a lead that was a mistake or is to be tried again', async () => {
    if (!E2E_DB_ENABLED) return;
    says = read({ junk: true });
    const [mistake, later] = [await arrived(crm), await arrived(crm)];
    await judge();
    await crm.call(crm.owner.token, 'post', `/crm/leads/${mistake}/verify`, 200, { result: 'MISTAKE' });
    await crm.call(crm.owner.token, 'post', `/crm/leads/${later}/verify`, 200, { result: 'TRY_AGAIN', followUpAt: new Date(Date.now() + 86_400_000).toISOString() });
    expect(await detail(crm, mistake)).toMatchObject({ verify: 'MISTAKE', marks: ['JUNK'], statusKey: 'new' });
    expect(await detail(crm, later)).toMatchObject({ verify: 'TRY_AGAIN', statusKey: 'new', nextFollowUpAt: expect.any(String) });
  });

  it('settles a doubtful lead from the ordinary call form too', async () => {
    if (!E2E_DB_ENABLED) return;
    says = read({ mistake: true });
    const [wants, silent] = [await arrived(crm), await arrived(crm)];
    await judge();
    await crm.call(crm.owner.token, 'post', `/crm/leads/${wants}/calls`, 200, { outcome: 'WANTS_PRICE' });
    await crm.call(crm.owner.token, 'post', `/crm/leads/${silent}/calls`, 200, { outcome: 'NO_ANSWER' });
    expect(await detail(crm, wants)).toMatchObject({ verify: 'INTERESTED', marks: [] });
    expect(await detail(crm, silent)).toMatchObject({ verify: 'NO_ANSWER', marks: ['MISTAKE'] });
  });

  it('closes the call check while scoring is off', async () => {
    if (!E2E_DB_ENABLED) return;
    says = read({ mistake: true });
    const id = await arrived(crm);
    await judge();
    await crm.publish({ features: { ...on, aiScore: false } });
    await crm.call(crm.owner.token, 'post', `/crm/leads/${id}/verify`, 403, { result: 'INTERESTED' });
    await crm.publish({ features: on });
  });

  it('says not judged, and does not ask again and again, when the model answers nonsense', async () => {
    if (!E2E_DB_ENABLED) return;
    says = () => 'I think this one is hot!';
    const id = await arrived(crm);
    await judge();
    await judge();
    expect(await detail(crm, id)).toMatchObject({ temperature: null, judgement: null, statusKey: 'new' });
    expect((await runs(crm, id)).map((run) => run.failed)).toEqual([true, true]);
  });

  it('asks nothing for a lead typed in by staff, or when the month is used up, or with scoring off', async () => {
    if (!E2E_DB_ENABLED) return;
    const typed = await crm.lead(crm.owner.token);
    await judge();
    expect(await runs(crm, typed.id)).toEqual([]);

    const ai: CrmSetup['ai'] = { ...STARTER_SETUP.ai, monthlyRuns: 0 };
    await crm.publish({ features: on, ai });
    const spent = await arrived(crm);
    await judge();
    expect(await runs(crm, spent)).toEqual([]);
    expect(await detail(crm, spent)).toMatchObject({ temperature: null, statusKey: 'new' });

    await crm.publish({ features: { ...on, aiScore: false }, ai: STARTER_SETUP.ai });
    const off = await arrived(crm);
    await judge();
    expect(await runs(crm, off)).toEqual([]);
    await crm.publish({ features: on });
  });

  it('keeps one company away from another, and lets the shop change what a signal is worth', async () => {
    if (!E2E_DB_ENABLED) return;
    const live = await other.call(other.owner.token, 'get', '/crm/setup', 200);
    await other.call(other.owner.token, 'patch', '/crm/setup', 200, { version: live.version, changes: { scoring: { ...STARTER_SETUP.scoring, hotFrom: 100 } } });
    // The AI's marks and monthly number stay SoftDigit's to set.
    await other.call(other.owner.token, 'patch', '/crm/setup', 403, { version: live.version + 1, changes: { ai: STARTER_SETUP.ai } });
    const theirs = await arrived(other);
    await judge();
    expect(await detail(other, theirs)).toMatchObject({ temperature: 'WARM', points: 65 });
    expect(await listed(crm, 'temperature=WARM')).not.toContain(theirs);
    await crm.call(crm.owner.token, 'post', `/crm/leads/${theirs}/verify`, 404, { result: 'INTERESTED' });
  });
});
