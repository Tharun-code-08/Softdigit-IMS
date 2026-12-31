import { createHmac, randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import type { Queue } from 'bullmq';
import request = require('supertest');
import { encryptSecret, getSmtpCredentialsKey } from '../src/common/crypto/secret-cipher';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ActionRegistry } from '../src/common/workflow-engine/plugins/action-registry';
import { AUTOMATION_QUEUE } from '../src/modules/crm/automations/automation.jobs';
import type { Automation, Step, TriggerType } from '../src/modules/crm/automations/automation.schema';
import { AutomationTriggers } from '../src/modules/crm/automations/automation-triggers.service';
import { TemplatesService } from '../src/modules/crm/inbox/templates.service';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { MetaGraphClient, MetaGraphError } from '../src/modules/whatsapp-business/meta-graph.client';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { setModule } from './helpers/module-config';

const APP_SECRET = 'e2e-automation-secret';
const digits = (length: number) => String(Math.floor(Math.random() * 10 ** length)).padStart(length, '0');
const HOUR = 3_600_000;

const on = { ...STARTER_SETUP.features, automations: true };
const auto = (key: string, type: TriggerType, steps: Step[], more: Partial<Automation> = {}): Automation => ({ key, name: key, active: true, trigger: { type, to: '' }, when: [], steps, activeSince: null, ...more });
const label = (text: string): Step => ({ kind: 'do', action: 'label', label: text });
const wait = (minutes: number): Step => ({ kind: 'wait', minutes, workingHours: false });
const status = (statusKey: string): Step => ({ kind: 'do', action: 'status', statusKey });

/** What happens by itself (#1095). Meta is never called. */
describe('CRM automations (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let meera: Person;
  let number: string;
  let template: string;
  const templates: Array<{ to: string; name: string }> = [];
  let refuses = false;
  /** The next send goes out and never comes back, like a server that is killed while it waits. */
  let hangs = false;
  const saved: Record<string, string | undefined> = {};
  jest.setTimeout(240_000);

  const db = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  /** One round of the sweep for this company, `later` than now. */
  const tick = (later = 0) => app.get(AutomationTriggers, { strict: false }).company(crm.owner.companyId, new Date(Date.now() + later));
  /** Several rounds: what an automation does is read in the next one. */
  const settle = async () => { for (let i = 0; i < 6; i += 1) await tick(1_000); };
  const runs = async (leadId: string): Promise<Json[]> => (await crm.call(crm.owner.token, 'get', `/crm/leads/${leadId}/automation-runs`, 200)).slice().reverse();
  const stored = (id: string) => db(() => crm.prisma.crmLead.findUniqueOrThrow({ where: { id }, include: { activities: true } }));
  const lead = (more: Json = {}) => crm.lead(priya.token, more);
  const publish = (automations: Automation[], more: Json = {}) => crm.publish({ features: on, automations, ...more });

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [key, value] of Object.entries({ WHATSAPP_APP_SECRET: APP_SECRET, SMTP_CREDENTIALS_KEY: 'e2e-credentials-key-for-inbox' })) { saved[key] = process.env[key]; process.env[key] = value; }
    app = await createE2eApp();
    // The tests turn the sweep by hand.
    await app.get<Queue>(getQueueToken(AUTOMATION_QUEUE), { strict: false }).pause();
    jest.spyOn(app.get(MetaGraphClient, { strict: false }), 'sendTemplate').mockImplementation(async (_n, _t, address, name) => {
      if (refuses) throw new MetaGraphError('This number cannot be written to', 400);
      templates.push({ to: address, name });
      if (hangs) { hangs = false; return new Promise<string>(() => undefined); }
      return `wamid.tpl-${randomUUID()}`;
    });
    jest.spyOn(app.get(TemplatesService, { strict: false }), 'asOfNow').mockImplementation(async (row) => row);
    crm = await crmCompany(app);
    await setModule(app, crm.owner, 'approvals', true);
    [priya, meera] = [await crm.person('Priya'), await crm.person('Meera', crm.shopB)];
    number = `11${digits(13)}`;
    await db(() => crm.prisma.channelAccount.create({ data: { companyId: crm.owner.companyId, channel: 'WHATSAPP', provider: 'meta', businessAccountId: `waba-${number}`, phoneNumberId: number, displayPhone: '+91 90000 00000', verifiedName: 'E2E', accessToken: encryptSecret('own-token', getSmtpCredentialsKey()), status: 'ACTIVE' } }));
    template = (await db(() => crm.prisma.crmWaTemplate.create({ data: { companyId: crm.owner.companyId, wabaId: `waba-${number}`, title: 'Hello', name: `hello_${digits(6)}`, language: 'en', category: 'UTILITY', body: 'Thank you for your enquiry.', status: 'APPROVED' } }))).id;
  });
  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    if (!app) return;
    await app.get<Queue>(getQueueToken(AUTOMATION_QUEUE), { strict: false }).resume();
    await app.close();
  });

  /** A WhatsApp message from this number, as Meta delivers it; returns once it is saved. */
  async function writesIn(phone: string, text: string): Promise<void> {
    const count = () => db(() => crm.prisma.crmMessage.count({ where: { companyId: crm.owner.companyId, direction: 'IN' } }));
    const before = await count();
    const message = { id: `wamid.${randomUUID()}`, from: `91${phone}`, type: 'text', text: { body: text }, timestamp: String(Math.floor(Date.now() / 1000)) };
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: number }, contacts: [{ wa_id: message.from, profile: { name: 'Ravi' } }], messages: [message] } }] }] });
    const signature = `sha256=${createHmac('sha256', APP_SECRET).update(body).digest('hex')}`;
    expect((await request(app.getHttpServer()).post('/api/v1/agent-platform/whatsapp/webhook').set('Content-Type', 'application/json').set('x-hub-signature-256', signature).send(body)).status).toBe(200);
    // The message is saved after the answer to Meta.
    for (let tries = 0; tries < 100 && (await count()) === before; tries += 1) await new Promise((done) => setTimeout(done, 100));
  }

  it('acts once on a new lead that fits, and says which way it went', async () => {
    if (!E2E_DB_ENABLED) return;
    await publish([auto('walk', 'lead_created', [
      label('walk in'),
      { kind: 'if', all: [{ field: 'city', is: 'equals', value: 'Salem' }], then: [{ kind: 'do', action: 'task', title: 'Call Salem', inMinutes: 60 }], otherwise: [status('nurturing')] },
      { kind: 'do', action: 'notify', who: 'owner', text: 'Have a look' },
    ], { when: [{ field: 'source', is: 'equals', value: 'walk_in' }] })]);
    const fits = await lead({ city: 'Salem' });
    const other = await lead({ sourceKey: 'phone_call' });
    await settle();
    await settle();
    expect(await runs(fits.id)).toMatchObject([{ name: 'walk', state: 'DONE', steps: [
      { what: 'label', state: 'DONE', note: 'Label: walk in' },
      { what: 'if', note: 'Yes: City is Salem' },
      { what: 'task', note: 'Follow-up: Call Salem' },
      { what: 'notify', note: expect.stringMatching(/^Told .+: Have a look$/) },
    ] }]);
    expect(await runs(other.id)).toEqual([]);
    const after = await stored(fits.id);
    expect(after).toMatchObject({ labels: ['walk in'], statusKey: 'assigned' });
    expect((await crm.call(priya.token, 'get', `/crm/leads/${fits.id}`, 200)).labels).toEqual(['walk in']);
    expect(after.activities.filter((one) => one.body === 'Call Salem')).toHaveLength(1);
  });

  it('does not tell a hidden budget through the choice it made', async () => {
    if (!E2E_DB_ENABLED) return;
    await publish([auto('big', 'lead_created', [{ kind: 'if', all: [{ field: 'budget', is: 'at_least', value: '100000' }], then: [label('call first')], otherwise: [] }])]);
    const big = await lead({ budget: 450000 });
    await publish([auto('big', 'lead_created', [{ kind: 'if', all: [{ field: 'budget', is: 'at_least', value: '100000' }], then: [label('call first')], otherwise: [] }])], { hidden: [{ key: 'budget', roles: ['SALES'] }] });
    await settle();
    expect((await runs(big.id))[0].steps[0].note).toBe('Yes: Budget is at least ₹1,00,000');
    for (const path of [`/crm/leads/${big.id}/automation-runs`, '/crm/automation-runs', '/crm/setup']) {
      const answer = JSON.stringify(await crm.call(priya.token, 'get', path, 200));
      expect([path, answer]).not.toEqual([path, expect.stringMatching(/1,00,000|100000/)]);
      if (path !== '/crm/setup') expect([path, answer]).toEqual([path, expect.stringContaining('A choice was made')]);
    }
    await publish([], { hidden: [] });
  });

  it('waits, goes on when the time has come, and can be stopped by a person', async () => {
    if (!E2E_DB_ENABLED) return;
    await publish([auto('later', 'lead_created', [wait(60), label('after an hour')])]);
    const goes = await lead();
    const halted = await lead();
    await settle();
    expect(await runs(goes.id)).toMatchObject([{ state: 'WAITING' }]);
    const [{ id }] = await runs(halted.id);
    // A lead of another shop: its runs are not there for this person.
    await crm.call(meera.token, 'get', `/crm/leads/${halted.id}/automation-runs`, 404);
    await crm.call(meera.token, 'post', `/crm/automation-runs/${id}/stop`, 404);
    await crm.call(meera.token, 'post', `/crm/automation-runs/${id}/retry`, 404, {});
    expect(await crm.call(meera.token, 'get', '/crm/automation-runs', 200)).toEqual([]);
    expect(await crm.call(priya.token, 'post', `/crm/automation-runs/${id}/stop`, 200)).toMatchObject({ state: 'STOPPED', reason: 'Stopped by Priya' });
    await tick(2 * HOUR);
    expect(await runs(goes.id)).toMatchObject([{ state: 'DONE' }]);
    expect((await stored(goes.id)).labels).toEqual(['after an hour']);
    expect((await stored(halted.id)).labels).toEqual([]);
  });

  it('does not let automations start each other for ever', async () => {
    if (!E2E_DB_ENABLED) return;
    const nurturing = STARTER_SETUP.statuses.find((one) => one.key === 'nurturing')!;
    const to = (key: string, name: string, from: string) => auto(name, 'status_changed', [status(key)], { trigger: { type: 'status_changed', to: from } });
    await publish([auto('kick', 'lead_created', [status('nurturing')]), to('warm_up', 'ping', 'nurturing'), to('nurturing', 'pong', 'warm_up')], { statuses: [...STARTER_SETUP.statuses, { ...nurturing, key: 'warm_up', name: 'Warm up' }] });
    const one = await lead();
    await settle();
    await settle();
    const made = await runs(one.id);
    expect(made.map((run) => [run.name, run.state])).toEqual([['kick', 'DONE'], ['ping', 'DONE'], ['pong', 'DONE'], ['ping', 'STOPPED']]);
    expect(made[3].reason).toBe('It would have started itself again');
    await publish([], { statuses: [...STARTER_SETUP.statuses, { ...nurturing, key: 'warm_up', name: 'Warm up', active: false }] });
  });

  it('stops what runs when switched off, and starts nothing old when switched on again', async () => {
    if (!E2E_DB_ENABLED) return;
    const automations = [auto('later', 'lead_created', [wait(60), label('late')])];
    await publish(automations);
    const before = await lead();
    await settle();
    await crm.publish({ features: { ...on, automations: false }, automations });
    const meanwhile = await lead();
    await tick(2 * HOUR);
    await crm.call(priya.token, 'get', `/crm/leads/${before.id}/automation-runs`, 403);
    await publish(automations);
    await settle();
    expect(await runs(before.id)).toMatchObject([{ state: 'STOPPED', reason: 'Automations are switched off' }]);
    expect(await runs(meanwhile.id)).toEqual([]);
  });

  it('waits for a yes before it goes on', async () => {
    if (!E2E_DB_ENABLED) return;
    await publish([auto('ask', 'lead_created', [{ kind: 'do', action: 'approval', approverId: crm.owner.user.id, text: 'Give a discount?' }, label('approved')])]);
    const one = await lead();
    await settle();
    expect(await runs(one.id)).toMatchObject([{ state: 'APPROVAL' }]);
    expect((await stored(one.id)).labels).toEqual([]);
    const asked = await db(() => crm.prisma.approvalRequest.findFirstOrThrow({ where: { companyId: crm.owner.companyId, referenceId: one.id, approvalType: 'CRM_AUTOMATION' } }));
    await crm.call(crm.owner.token, 'post', `/approvals/${asked.id}/approve`, 200, {});
    await settle();
    expect(await runs(one.id)).toMatchObject([{ state: 'DONE' }]);
    expect((await stored(one.id)).labels).toEqual(['approved']);
  });

  it('writes only with permission, once, and goes on when they answer', async () => {
    if (!E2E_DB_ENABLED) return;
    await publish([auto('hello', 'lead_created', [
      { kind: 'do', action: 'message', templateId: template },
      { kind: 'wait_reply', minutes: 60, workingHours: false },
      { kind: 'if', all: [{ field: 'replied', is: 'equals', value: 'yes' }], then: [label('answered')], otherwise: [label('silent')] },
    ])], { features: { ...on, inbox: true } });
    const phones = [`9${digits(9)}`, `9${digits(9)}`, `9${digits(9)}`];
    const [agreed, quiet, unasked] = [await lead({ phone: phones[0] }), await lead({ phone: phones[1] }), await lead({ phone: phones[2] })];
    for (const one of [agreed, quiet]) await crm.call(priya.token, 'post', `/crm/leads/${one.id}/permissions`, 200, { given: true, agreed: [{ channel: 'WHATSAPP', purpose: 'SERVICE' }] });
    await settle();
    await settle();
    expect(templates.map((one) => one.to).sort()).toEqual([`91${phones[0]}`, `91${phones[1]}`].sort());
    expect(await runs(unasked.id)).toMatchObject([{ steps: [{ what: 'message', state: 'SKIPPED', note: 'No permission for service messages on record' }] }]);
    expect(await runs(agreed.id)).toMatchObject([{ state: 'WAITING', waitingFor: 'reply' }]);

    await writesIn(phones[0]!, 'Yes please');
    await settle();
    expect(await runs(agreed.id)).toMatchObject([{ state: 'DONE' }]);
    expect((await stored(agreed.id)).labels).toEqual(['answered']);
    await tick(2 * HOUR);
    expect((await stored(quiet.id)).labels).toEqual(['silent']);
  });

  it('sends a second message when the first gets no answer, and then asks a person to call', async () => {
    if (!E2E_DB_ENABLED) return;
    const noReply = (steps: Step[]): Step => ({ kind: 'if', all: [{ field: 'replied', is: 'equals', value: 'no' }], then: steps, otherwise: [] });
    const arun = await crm.person('Arun');
    await publish([auto('instagram', 'lead_created', [
      { kind: 'do', action: 'assign', to: 'rule' },
      { kind: 'do', action: 'message', templateId: template },
      { kind: 'wait_reply', minutes: 120, workingHours: false },
      noReply([{ kind: 'do', action: 'message', templateId: template }, { kind: 'wait_reply', minutes: 120, workingHours: false }, noReply([{ kind: 'do', action: 'task', title: 'Call them', inMinutes: 0 }])]),
    ], { when: [{ field: 'source', is: 'equals', value: 'instagram' }] })], { features: { ...on, inbox: true }, assignment: [{ shopIds: [crm.shopA], cities: [], productGroups: [], userIds: [arun.id] }] });
    const phone = `9${digits(9)}`;
    const one = await lead({ phone, sourceKey: 'instagram' });
    await crm.call(priya.token, 'post', `/crm/leads/${one.id}/permissions`, 200, { given: true, agreed: [{ channel: 'WHATSAPP', purpose: 'SERVICE' }] });
    await settle();
    // A message of theirs from before the question is no answer to it.
    const period = await db(() => crm.prisma.crmPeriod.findFirstOrThrow({ where: { leadId: one.id } }));
    await db(() => crm.prisma.crmMessage.create({ data: { companyId: crm.owner.companyId, conversationId: period.conversationId, periodId: period.id, direction: 'IN', status: 'READ', body: 'Earlier', externalId: `wamid.${randomUUID()}`, at: new Date(Date.now() - HOUR), createdAt: new Date(Date.now() - HOUR) } }));
    await settle();
    expect(await runs(one.id)).toMatchObject([{ state: 'WAITING', waitingFor: 'reply' }]);
    await tick(HOUR);
    expect(templates.filter((sent) => sent.to === `91${phone}`)).toHaveLength(1);
    for (const later of [3 * HOUR, 6 * HOUR]) { await tick(later); await tick(later); }
    expect(templates.filter((sent) => sent.to === `91${phone}`)).toHaveLength(2);
    expect(await runs(one.id)).toMatchObject([{ state: 'DONE' }]);
    expect((await stored(one.id)).activities.map((item) => item.body)).toContain('Call them');
    expect((await stored(one.id)).ownerId).toBe(arun.id);
  });

  it('leaves alone who answered, where the wait says so', async () => {
    if (!E2E_DB_ENABLED) return;
    await publish([auto('remind', 'lead_created', [
      { kind: 'do', action: 'message', templateId: template },
      { kind: 'wait_reply', minutes: 60, workingHours: false, stopIfAnswered: true },
      label('reminded'),
    ])], { features: { ...on, inbox: true } });
    const [answers, silent] = [await lead(), await lead()];
    for (const one of [answers, silent]) await crm.call(priya.token, 'post', `/crm/leads/${one.id}/permissions`, 200, { given: true, agreed: [{ channel: 'WHATSAPP', purpose: 'SERVICE' }] });
    await settle();
    await settle();
    const period = await db(() => crm.prisma.crmPeriod.findFirstOrThrow({ where: { leadId: answers.id } }));
    await db(() => crm.prisma.crmMessage.create({ data: { companyId: crm.owner.companyId, conversationId: period.conversationId, periodId: period.id, direction: 'IN', status: 'READ', body: 'Yes', externalId: `wamid.${randomUUID()}`, at: new Date() } }));
    await tick(2 * HOUR);
    await tick(2 * HOUR);
    expect(await runs(answers.id)).toMatchObject([{ state: 'DONE', steps: [{ what: 'message' }, { what: 'wait_reply', note: 'They answered: nothing more to do' }] }]);
    expect((await stored(answers.id)).labels).toEqual([]);
    expect((await stored(silent.id)).labels).toEqual(['reminded']);
  });

  it('asks again for permission right before it writes', async () => {
    if (!E2E_DB_ENABLED) return;
    await publish([auto('later', 'lead_created', [wait(60), { kind: 'do', action: 'message', templateId: template }])], { features: { ...on, inbox: true } });
    const phone = `9${digits(9)}`;
    const one = await lead({ phone });
    const agreed = [{ channel: 'WHATSAPP', purpose: 'SERVICE' }];
    await crm.call(priya.token, 'post', `/crm/leads/${one.id}/permissions`, 200, { given: true, agreed });
    await settle();
    await crm.call(priya.token, 'post', `/crm/leads/${one.id}/permissions`, 200, { given: false, agreed });
    await tick(2 * HOUR);
    expect(templates.filter((sent) => sent.to === `91${phone}`)).toEqual([]);
    expect((await runs(one.id))[0].steps.at(-1)).toMatchObject({ what: 'message', state: 'SKIPPED' });
  });

  it('keeps what was on through a later publish, and stops when the CRM is switched off', async () => {
    if (!E2E_DB_ENABLED) return;
    const automations = [auto('later', 'lead_created', [wait(60), label('late')])];
    await publish(automations);
    const one = await lead();
    // Published again before the sweep came round: the lead still counts.
    await publish(automations);
    await settle();
    expect(await runs(one.id)).toMatchObject([{ state: 'WAITING' }]);
    await setModule(app, crm.owner, 'crm', false);
    await tick(2 * HOUR);
    await setModule(app, crm.owner, 'crm', true);
    expect(await runs(one.id)).toMatchObject([{ state: 'STOPPED', reason: 'The CRM is switched off' }]);
  });

  it('does not let a late follow-up make late follow-ups for ever', async () => {
    if (!E2E_DB_ENABLED) return;
    await publish([auto('late', 'follow_up_late', [{ kind: 'do', action: 'task', title: 'Again', inMinutes: 0 }])]);
    const one = await lead({ followUpAt: new Date(Date.now() + 60_000).toISOString() });
    for (const minutes of [2, 3, 4, 5]) await tick(minutes * 60_000);
    expect((await runs(one.id)).map((run) => [run.state, run.reason])).toEqual([['DONE', null], ['STOPPED', 'It would have started itself again']]);
  });

  it('acts when a deal reaches a stage', async () => {
    if (!E2E_DB_ENABLED) return;
    await publish([auto('quoted', 'deal_stage', [label('quoted')], { trigger: { type: 'deal_stage', to: 'quoted' } })], { features: { ...on, deals: true } });
    const one = await lead();
    const deal = await crm.call(priya.token, 'post', `/crm/leads/${one.id}/deals`, 201, {});
    await settle();
    expect(await runs(one.id)).toEqual([]);
    await crm.call(priya.token, 'post', `/crm/deals/${deal.id}/stage`, 200, { stageKey: 'quoted' });
    await settle();
    expect((await stored(one.id)).labels).toEqual(['quoted']);
  });

  it('starts for each thing an automation can wait for, quotations aside', async () => {
    if (!E2E_DB_ENABLED) return;
    // The four of a quotation are with the quotations (`crm-deal-quotes`).
    const heard: TriggerType[] = ['lead_created', 'lead_assigned', 'status_changed', 'message_received', 'form_sent', 'no_answer', 'follow_up_late', 'date_reached', 'deal_stage'];
    // The date a lead needs it by, and the date a deal is expected on.
    const expected = auto('on_expected_on', 'date_reached', [label('expected_on')], { trigger: { type: 'date_reached', to: 'expected_on' } });
    await publish([...heard.map((type) => auto(`on_${type}`, type, [label(type)], { trigger: { type, to: type === 'date_reached' ? 'needed_by' : '' } })), expected], { features: { ...on, deals: true, inbox: true }, whatsapp: { ...STARTER_SETUP.whatsapp, shopId: crm.shopA } });
    const phone = `9${digits(9)}`;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const one = await lead({ phone, neededBy: today });
    await crm.call(crm.owner.token, 'post', `/crm/leads/${one.id}/owner`, 200, { ownerId: null });
    await crm.call(crm.owner.token, 'post', `/crm/leads/${one.id}/owner`, 200, { ownerId: priya.id });
    await crm.call(priya.token, 'post', `/crm/leads/${one.id}/calls`, 200, { outcome: 'NO_ANSWER' });
    await crm.call(priya.token, 'post', `/crm/leads/${one.id}/follow-ups`, 200, { dueAt: new Date(Date.now() + 60_000).toISOString() });
    const deal = await crm.call(priya.token, 'post', `/crm/leads/${one.id}/deals`, 201, {});
    await crm.call(priya.token, 'post', `/crm/deals/${deal.id}/stage`, 200, { stageKey: 'quoted' });
    await crm.call(priya.token, 'patch', `/crm/deals/${deal.id}`, 200, { expectedOn: today });
    // As the intake leaves a form once it has made or found the lead.
    await db(() => crm.prisma.crmSubmission.create({ data: { companyId: crm.owner.companyId, formId: randomUUID(), shopId: crm.shopA, via: 'FORM', externalId: randomUUID(), data: {}, state: 'DONE', leadId: one.id, processedAt: new Date() } }));
    await writesIn(phone, 'Hello');
    await settle();
    await tick(5 * 60_000);
    expect([...(await stored(one.id)).labels].sort()).toEqual([...heard, 'expected_on'].sort());
  });

  it('takes back what an automation did, once, and starts nothing by doing so', async () => {
    if (!E2E_DB_ENABLED) return;
    const kavin = await crm.person('Kavin');
    await publish([auto('all', 'lead_created', [label('vip'), { kind: 'do', action: 'points', points: 30 }, { kind: 'do', action: 'task', title: 'Call them', inMinutes: 60 }, { kind: 'do', action: 'assign', to: kavin.id }])]);
    const [one, moved] = [await lead(), await lead()];
    await settle();
    const get = (id: string) => crm.call(crm.owner.token, 'get', `/crm/leads/${id}`, 200);
    const undo = (id: string, line: Json, status: number) => crm.call(crm.owner.token, 'post', `/crm/leads/${id}/history/${line.id}/undo`, status);
    const lines = async (id: string) => ((await get(id)).timeline as Json[]).filter((line) => line.canUndo && (line.rule === 'Automation: all' || line.kind === 'ACTIVITY'));
    const did = await lines(one.id);
    expect(did).toHaveLength(4);
    // What is kept for taking back stays on the server.
    expect(did.every((line) => line.data?.undo === undefined)).toBe(true);
    const statusBefore = (await get(one.id)).undo;
    const started = (await runs(one.id)).length;
    for (const line of did) await undo(one.id, line, 200);
    await settle();
    expect(await stored(one.id)).toMatchObject({ labels: [], addedPoints: 0, points: null, temperature: null, ownerId: priya.id, activities: [], nextFollowUpAt: null });
    expect((await runs(one.id)).length).toBe(started);
    // The status is taken back on its own: what else was taken back does not stand in its way.
    expect((await get(one.id)).undo).toEqual(statusBefore);
    expect(await undo(one.id, did[0]!, 409)).toMatchObject({ code: 'NOTHING_TO_UNDO' });

    // Somebody moved the follow-up since: that stays.
    const task = (await lines(moved.id)).find((line) => line.kind === 'ACTIVITY')!;
    await crm.call(crm.owner.token, 'patch', `/crm/follow-ups/${task.id}`, 200, { dueAt: '2027-02-01T10:00:00Z' });
    expect(await undo(moved.id, task, 409)).toMatchObject({ code: 'CHANGED_SINCE' });
    expect((await stored(moved.id)).activities).toHaveLength(1);

    // Somebody gave the lead on since: that stays.
    await crm.call(crm.owner.token, 'post', `/crm/leads/${moved.id}/owner`, 200, { ownerId: priya.id });
    const given = (await lines(moved.id)).find((line) => line.type === 'OWNER')!;
    expect(await undo(moved.id, given, 409)).toMatchObject({ code: 'CHANGED_SINCE' });
    expect((await stored(moved.id)).ownerId).toBe(priya.id);
  });

  it('does not repeat a call to another system that got no answer', async () => {
    if (!E2E_DB_ENABLED) return;
    await db(() => crm.prisma.integrationConnection.create({ data: { companyId: crm.owner.companyId, name: 'hook', baseUrl: 'https://hooks.example.com' } }));
    const calls = jest.spyOn(app.get(ActionRegistry, { strict: false }), 'execute').mockResolvedValue({ performed: false, detail: 'webhook: timed out', retryable: true });
    await publish([auto('tell', 'lead_created', [{ kind: 'do', action: 'webhook', connection: 'hook', path: '' }])]);
    const one = await lead();
    await settle();
    await tick(2 * HOUR);
    expect(await runs(one.id)).toMatchObject([{ state: 'FAILED', steps: [{ what: 'webhook', state: 'UNSURE' }] }]);
    expect(calls.mock.calls.filter(([spec]) => spec.params?.connection === 'hook')).toHaveLength(1);
    calls.mockRestore();
  });

  it('refuses to publish a condition on something that is not there', async () => {
    if (!E2E_DB_ENABLED) return;
    const moon = auto('moon', 'lead_created', [label('x')], { when: [{ field: 'source', is: 'equals', value: 'moon' }] });
    await expect(publish([moon])).rejects.toThrow(/there is no lead source "moon"/);
  });

  it('refuses half a condition', async () => {
    if (!E2E_DB_ENABLED) return;
    const half = auto('half', 'lead_created', [label('x')], { when: [{ field: 'source', is: 'not', value: '' }] });
    await expect(publish([half])).rejects.toThrow(/Give every condition a value/);
  });

  it('shows what an automation would do for a lead, without doing it', async () => {
    if (!E2E_DB_ENABLED) return;
    await publish([], { features: { ...on, inbox: true } });
    const one = await lead({ city: 'Salem' });
    const draft = auto('draft', 'lead_created', [label('tried'), wait(60), { kind: 'do', action: 'message', templateId: template }], { when: [{ field: 'city', is: 'equals', value: 'Salem' }] });
    const sent = templates.length;
    expect(await crm.call(crm.owner.token, 'post', '/crm/automations/test', 200, { leadId: one.id, automation: draft })).toEqual({
      starts: true,
      because: ['Yes: City is Salem'],
      steps: ['Would add the label tried', 'Would wait 1 hour', 'Would send the WhatsApp message "Hello", if the lead agreed to it'],
    });
    await settle();
    expect(await runs(one.id)).toEqual([]);
    expect((await stored(one.id)).labels).toEqual([]);
    expect(templates).toHaveLength(sent);
    // Salespeople do not change automations.
    await crm.call(priya.token, 'post', '/crm/automations/test', 403, { leadId: one.id, automation: draft });
    expect(await crm.call(crm.owner.token, 'get', '/crm/automations/choices', 200)).toMatchObject({ templates: [{ id: template, title: 'Hello' }], people: expect.arrayContaining([expect.objectContaining({ id: priya.id, name: 'Priya' })]) });
  });

  it('shows a refusal, and tries again only when a person says so', async () => {
    if (!E2E_DB_ENABLED) return;
    await publish([auto('hello', 'lead_created', [{ kind: 'do', action: 'message', templateId: template }, label('greeted')])], { features: { ...on, inbox: true } });
    const phone = `9${digits(9)}`;
    const one = await lead({ phone });
    await crm.call(priya.token, 'post', `/crm/leads/${one.id}/permissions`, 200, { given: true, agreed: [{ channel: 'WHATSAPP', purpose: 'SERVICE' }] });
    refuses = true;
    await settle();
    refuses = false;
    await settle();
    const [failed] = await runs(one.id);
    expect(failed).toMatchObject({ state: 'FAILED', reason: 'This number cannot be written to' });
    expect((await crm.call(priya.token, 'get', '/crm/automation-runs?state=FAILED', 200)).map((run: Json) => run.leadId)).toContain(one.id);
    expect(templates.filter((sent) => sent.to === `91${phone}`)).toEqual([]);
    await crm.call(priya.token, 'post', `/crm/automation-runs/${failed.id}/retry`, 409, { sent: true });
    expect(await crm.call(priya.token, 'post', `/crm/automation-runs/${failed.id}/retry`, 200, {})).toMatchObject({ state: 'DONE' });
    expect(templates.filter((sent) => sent.to === `91${phone}`)).toHaveLength(1);
    expect((await stored(one.id)).labels).toEqual(['greeted']);
  });

  it('never repeats by itself what may have gone before the program stopped', async () => {
    if (!E2E_DB_ENABLED) return;
    await publish([auto('crash', 'lead_created', [wait(60), label('after')])]);
    const one = await lead();
    await settle();
    const [{ id }] = await runs(one.id);
    // As left behind by a worker that died while sending: written down, not finished, and its time over.
    await db(() => crm.prisma.crmAutomationStep.create({ data: { companyId: crm.owner.companyId, runId: id, seq: 90, at: '0', what: 'message', state: 'CLAIMED' } }));
    await db(() => crm.prisma.crmAutomationRun.update({ where: { id }, data: { state: 'RUNNING', resumeAt: new Date(Date.now() - 1_000) } }));
    await settle();
    expect(await runs(one.id)).toMatchObject([{ state: 'FAILED' }]);
    expect((await runs(one.id))[0].steps.at(-1)).toMatchObject({ state: 'UNSURE' });
    expect(await crm.call(priya.token, 'post', `/crm/automation-runs/${id}/retry`, 200, { sent: true })).toMatchObject({ state: 'DONE' });
    expect((await stored(one.id)).labels).toEqual(['after']);
  });

  it('does not send again what was on its way when the server died', async () => {
    if (!E2E_DB_ENABLED) return;
    await publish([auto('killed', 'lead_created', [{ kind: 'do', action: 'message', templateId: template }, label('after')])], { features: { ...on, inbox: true } });
    const phone = `9${digits(9)}`;
    const one = await lead({ phone });
    await crm.call(priya.token, 'post', `/crm/leads/${one.id}/permissions`, 200, { given: true, agreed: [{ channel: 'WHATSAPP', purpose: 'SERVICE' }] });
    hangs = true;
    const sentTo = () => templates.filter((sent) => sent.to === `91${phone}`);
    // The round that sends never ends, so it is not waited for.
    for (let turn = 0; turn < 6 && sentTo().length === 0; turn += 1) await Promise.race([tick(1_000), new Promise((done) => setTimeout(done, 2_000))]);
    expect(sentTo()).toHaveLength(1);
    await tick(10 * 60_000);
    await tick(20 * 60_000);
    expect(sentTo()).toHaveLength(1);
    const [stuck] = await runs(one.id);
    expect(stuck).toMatchObject({ state: 'FAILED' });
    expect(stuck.steps.at(-1)).toMatchObject({ what: 'message', state: 'UNSURE' });
    expect((await stored(one.id)).labels).toEqual([]);
  });

  it('refuses to publish what only a fact or a person may do', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [steps, message] of [
      [[status('converted')], /set by what happens/],
      [[status('lost')], /a person closes a lead/],
      [[{ kind: 'do', action: 'message', templateId: randomUUID() } as Step], /WhatsApp inbox/],
      [[{ kind: 'do', action: 'webhook', connection: 'nowhere', path: '' } as Step], /no saved connection/],
    ] as const) {
      await expect(publish([auto('bad', 'lead_created', [...steps])])).rejects.toThrow(message);
    }
  });

  it('writes to a lead three times a day at most', async () => {
    if (!E2E_DB_ENABLED) return;
    const message: Step = { kind: 'do', action: 'message', templateId: template };
    await publish([auto('many', 'lead_created', [message, message, message, message])], { features: { ...on, inbox: true } });
    const phone = `9${digits(9)}`;
    const one = await lead({ phone });
    await crm.call(priya.token, 'post', `/crm/leads/${one.id}/permissions`, 200, { given: true, agreed: [{ channel: 'WHATSAPP', purpose: 'SERVICE' }] });
    await settle();
    await settle();
    expect(templates.filter((sent) => sent.to === `91${phone}`)).toHaveLength(3);
    expect((await runs(one.id))[0].steps.at(-1)).toMatchObject({ state: 'SKIPPED', note: 'This lead had 3 automatic messages in the last day' });
  });

  // Last: it uses up the runs of the company for the day.
  it('starts twenty runs a day for a lead and five hundred for a company at most', async () => {
    if (!E2E_DB_ENABLED) return;
    await publish([auto('limited', 'lead_created', [label('ran')])]);
    const seed = (leadId: string, count: number) => db(() => crm.prisma.crmAutomationRun.createMany({ data: Array.from({ length: count }, () => ({ companyId: crm.owner.companyId, automationKey: 'seed', setupVersion: 1, recordType: 'lead', recordId: leadId, leadId, sourceKey: randomUUID(), state: 'DONE' })) }));
    const busy = await lead();
    await seed(busy.id, 20);
    await settle();
    expect((await runs(busy.id)).at(-1)).toMatchObject({ state: 'STOPPED', reason: 'This lead had 20 runs today' });
    await seed(busy.id, 500);
    const next = await lead();
    await settle();
    expect(await runs(next.id)).toMatchObject([{ state: 'STOPPED', reason: 'The company had 500 runs today' }]);
    expect((await stored(next.id)).labels).toEqual([]);
  });
});
