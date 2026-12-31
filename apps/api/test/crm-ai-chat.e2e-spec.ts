import { createHmac, randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import type { Queue } from 'bullmq';
import request = require('supertest');
import { encryptSecret, getSmtpCredentialsKey } from '../src/common/crypto/secret-cipher';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { AI_PROVIDER } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import type { AiConversationRequest, AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { CrmChatService } from '../src/modules/crm-ai/chat.service';
import { CRM_AI_CHAT_QUEUE } from '../src/modules/crm-ai/chat.jobs';
import { IntakeService } from '../src/modules/crm/forms/intake.service';
import { TemplatesService } from '../src/modules/crm/inbox/templates.service';
import * as turnstile from '../src/common/security/turnstile';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { MetaGraphClient, MetaGraphError } from '../src/modules/whatsapp-business/meta-graph.client';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

const APP_SECRET = 'e2e-chat-secret';
const digits = (length: number) => String(Math.floor(Math.random() * 10 ** length)).padStart(length, '0');
const somebody = () => `919${digits(9)}`;

/** The AI's side of a WhatsApp chat (#1093). Meta and the model are never called. */
describe('the AI in the CRM inbox (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let number: string;
  const sent: Array<{ to: string; body: string }> = [];
  let asked: AiConversationRequest[] = [];
  let says: () => string | Promise<string>;
  const templates: Array<{ to: string; name: string }> = [];
  let send: jest.SpyInstance;
  const saved: Record<string, string | undefined> = {};
  jest.setTimeout(240_000);

  const calm = { wantsPerson: false, upset: false, cannotAnswer: false, aboutOrder: false, askedPrice: false };
  const model = (more: Json = {}) => () => JSON.stringify({ reply: 'What budget do you have in mind?', answers: [], ...calm, ...more });
  const on = { ...STARTER_SETUP.features, inbox: true, aiChat: true };

  const inCompany = <T>(company: CrmCompany, work: () => Promise<T>) => TenantContext.run({ companyId: company.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const db = <T>(work: () => Promise<T>) => inCompany(crm, work);

  async function writes(from: string, text: string, more: Json = {}) {
    const message = { id: `wamid.${randomUUID()}`, from, type: 'text', text: { body: text }, timestamp: String(Math.floor(Date.now() / 1000)), ...more };
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: number }, contacts: [{ wa_id: from, profile: { name: 'Ravi' } }], messages: [message] } }] }] });
    const signature = `sha256=${createHmac('sha256', APP_SECRET).update(body).digest('hex')}`;
    expect((await request(app.getHttpServer()).post('/api/v1/agent-platform/whatsapp/webhook').set('Content-Type', 'application/json').set('x-hub-signature-256', signature).send(body)).status).toBe(200);
  }
  /** The AI's turn, a little later than now. */
  const turn = (later = 60_000) => app.get(CrmChatService, { strict: false }).sweep(new Date(Date.now() + later));
  const chat = async (from: string) => {
    const period = await db(() => crm.prisma.crmPeriod.findFirstOrThrow({ where: { conversation: { address: `+${from}` }, endedAt: null }, include: { lead: true, messages: { orderBy: { createdAt: 'asc' } } } }));
    return period;
  };
  const to = (from: string) => sent.filter((one) => one.to === from).map((one) => one.body);
  const read = async (from: string) => crm.call(crm.owner.token, 'get', `/crm/inbox/${(await chat(from)).id}`, 200);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [key, value] of Object.entries({ WHATSAPP_APP_SECRET: APP_SECRET, SMTP_CREDENTIALS_KEY: 'e2e-credentials-key-for-inbox' })) { saved[key] = process.env[key]; process.env[key] = value; }
    app = await createE2eApp();
    await app.get<Queue>(getQueueToken(CRM_AI_CHAT_QUEUE), { strict: false }).pause();
    const graph = app.get(MetaGraphClient, { strict: false });
    send = jest.spyOn(graph, 'sendText').mockImplementation(async (_n, _t, address, body) => {
      sent.push({ to: address, body });
      return `wamid.out-${randomUUID()}`;
    });
    jest.spyOn(graph, 'sendTemplate').mockImplementation(async (_n, _t, address, name) => {
      templates.push({ to: address, name });
      return `wamid.tpl-${randomUUID()}`;
    });
    jest.spyOn(app.get(TemplatesService, { strict: false }), 'asOfNow').mockImplementation(async (row) => row);
    process.env.TURNSTILE_SITE_KEY = 'site-key';
    process.env.TURNSTILE_SECRET_KEY = 'secret-key';
    jest.spyOn(turnstile, 'verifyTurnstile').mockResolvedValue(undefined);
    const provider = app.get<AiProvider>(AI_PROVIDER, { strict: false });
    jest.spyOn(provider, 'isConfigured').mockReturnValue(true);
    jest.spyOn(provider, 'runConversation').mockImplementation(async (one) => {
      asked.push(one);
      const text = await says();
      one.onUsage?.({ model: one.model, provider: 'fake', inputTokens: 300, outputTokens: 60, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, attempt: 1, round: 0, estimated: false });
      return { text, model: one.model } as never;
    });
    crm = await crmCompany(app);
    priya = await crm.person('Priya');
    const phoneNumberId = `11${digits(13)}`;
    await db(() => crm.prisma.channelAccount.create({ data: { companyId: crm.owner.companyId, channel: 'WHATSAPP', provider: 'meta', businessAccountId: `waba-${phoneNumberId}`, phoneNumberId, displayPhone: '+91 90000 00000', verifiedName: 'E2E', accessToken: encryptSecret('own-token', getSmtpCredentialsKey()), status: 'ACTIVE' } }));
    number = phoneNumberId;
    const questions = STARTER_SETUP.questions.map((one) => (one.key === 'decision_maker' ? { ...one, ask: 'Who signs it off?' } : one));
    await crm.publish({ questions, features: on, assignment: [{ shopIds: [crm.shopA], cities: [], productGroups: [], userIds: [priya.id] }], whatsapp: { ...STARTER_SETUP.whatsapp, shopId: crm.shopA } });
  });
  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    if (!app) return;
    await app.get<Queue>(getQueueToken(CRM_AI_CHAT_QUEUE), { strict: false }).resume();
    await app.close();
  });
  beforeEach(async () => {
    asked = [];
    says = model();
    // A chat an earlier test left waiting would take this test's turn.
    if (E2E_DB_ENABLED) await db(() => crm.prisma.crmPeriod.updateMany({ where: { companyId: crm.owner.companyId, aiState: 'ON' }, data: { aiState: 'OFF', aiDueAt: null } }));
  });

  it('answers a new enquiry, says it is the assistant, and asks', async () => {
    if (!E2E_DB_ENABLED) return;
    const from = somebody();
    await writes(from, 'I need 20 office chairs');
    expect((await chat(from)).aiState).toBe('ON');
    await turn();
    expect(to(from)).toEqual([expect.stringMatching(/^Hello, I am .+'s assistant\. What budget do you have in mind\?$/)]);
    const after = await chat(from);
    expect(after).toMatchObject({ aiState: 'ON', aiAsked: 1, waitingSince: null });
    expect(after.lead!.statusKey).toBe('attempting');
    expect(after.messages.map((one) => [one.direction, one.byAi, one.status])).toEqual([['IN', false, 'RECEIVED'], ['OUT', true, 'SENT']]);
    // The number never goes to the model, and the model gets no tools.
    expect(asked[0]!.userMessage).not.toContain(from.slice(2));
    expect(asked[0]!.tools ?? []).toEqual([]);
    // No date shape is asked of a customer, and a question that is switched off is not asked.
    expect(asked[0]!.userMessage).not.toContain('YYYY');
    expect(asked[0]!.userMessage).not.toContain('Who signs it off?');
    expect(await db(() => crm.prisma.crmAiRun.count({ where: { companyId: crm.owner.companyId, leadId: after.leadId, kind: 'CHAT' } }))).toBe(1);

    // Nothing new: nothing more is said.
    await turn();
    expect(to(from)).toHaveLength(1);
  });

  it('keeps what was said, only from their own words, and hands over when all is known', async () => {
    if (!E2E_DB_ENABLED) return;
    const from = somebody();
    await writes(from, 'I need 20 office chairs');
    await turn();
    await writes(from, 'Budget is 40000 and I need them by 2027-01-15');
    says = model({ reply: 'Thank you.', answers: [{ key: 'budget', value: '40000', quote: 'Budget is 40000' }, { key: 'needed_by', value: '2027-01-15', quote: 'by 2027-01-15' }, { key: 'decision_maker', value: 'Boss', quote: 'my boss decides' }] });
    await turn();
    const after = await chat(from);
    expect(after.lead).toMatchObject({ statusKey: 'qualified', answers: {} });
    expect(Number(after.lead!.budget)).toBe(40000);
    expect(after.lead!.neededBy!.toISOString().slice(0, 10)).toBe('2027-01-15');
    expect(after).toMatchObject({ aiState: 'HANDED', aiDueAt: null });
    expect(after.aiNote).toContain('40000');
    expect(after.waitingSince).not.toBeNull();
    expect(to(from).at(-1)).toBe('A colleague will reply to you here.');
    expect(await read(from)).toMatchObject({ ai: { state: 'HANDED', note: after.aiNote } });

    // What the AI filled in can be taken back.
    const detail = await crm.call(crm.owner.token, 'get', `/crm/leads/${after.leadId}`, 200);
    const filled = (detail.timeline as Json[]).find((line) => line.type === 'CHANGED' && line.canUndo)!;
    await crm.call(crm.owner.token, 'post', `/crm/leads/${after.leadId}/history/${filled.id}/undo`, 200);
    expect((await chat(from)).lead).toMatchObject({ budget: null, neededBy: null });
  });

  it.each([
    ['somebody who asks for a person', { wantsPerson: true }, 'asked for a person'],
    ['somebody who is angry', { upset: true }, 'unhappy'],
    ['a question about an order', { aboutOrder: true }, 'order'],
    ['a reply with a price in it', { reply: 'Each chair is Rs. 2000' }, 'could not be sent'],
  ])('leaves %s to a person', async (_name, more, why) => {
    if (!E2E_DB_ENABLED) return;
    const from = somebody();
    says = model(more);
    await writes(from, 'I need 20 office chairs');
    await turn();
    expect(to(from)).toEqual([expect.stringMatching(/assistant\. A colleague will reply to you here\.$/)]);
    const after = await chat(from);
    expect(after).toMatchObject({ aiState: 'HANDED', aiNote: expect.stringContaining(why) });
    expect(after.waitingSince).not.toBeNull();
    // It stays quiet afterwards.
    says = model();
    await writes(from, 'Hello?');
    await turn();
    expect(to(from)).toHaveLength(1);
  });

  it('adds its own line about prices and goes on asking', async () => {
    if (!E2E_DB_ENABLED) return;
    const from = somebody();
    says = model({ askedPrice: true });
    await writes(from, 'What is the price of a chair?');
    await turn();
    expect(to(from)[0]).toContain('A colleague will tell you the price and whether it is in stock. What budget do you have in mind?');
    expect((await chat(from)).aiState).toBe('ON');
  });

  it('says nothing and calls a person when the model fails, or a voice note comes', async () => {
    if (!E2E_DB_ENABLED) return;
    const broken = somebody();
    says = () => { throw new Error('model away'); };
    await writes(broken, 'I need 20 office chairs');
    await turn();
    expect(to(broken)).toEqual([]);
    expect(await chat(broken)).toMatchObject({ aiState: 'HANDED', waitingSince: expect.any(Date) });

    const spoken = somebody();
    says = model();
    await writes(spoken, '', { type: 'audio', text: undefined, audio: { id: 'a1', mime_type: 'audio/ogg' } });
    await turn();
    expect(to(spoken).join(' ')).not.toContain('budget');
    expect((await chat(spoken)).aiState).toBe('HANDED');
  });

  it('hands over when the person does not answer in time', async () => {
    if (!E2E_DB_ENABLED) return;
    const from = somebody();
    await writes(from, 'I need 20 office chairs');
    await turn();
    await turn(3 * 3600_000);
    expect((await chat(from)).aiState).toBe('ON');
    await turn(5 * 3600_000);
    expect(await chat(from)).toMatchObject({ aiState: 'HANDED', aiNote: expect.stringContaining('No answer') });
    expect(to(from)).toHaveLength(1);
  });

  it('goes quiet when staff write, and is taken over and given back by hand', async () => {
    if (!E2E_DB_ENABLED) return;
    const from = somebody();
    await writes(from, 'I need 20 office chairs');
    await turn();
    const { id } = await chat(from);
    await crm.call(priya.token, 'post', `/crm/inbox/${id}/messages`, 200, { text: 'Priya here.', key: randomUUID() });
    expect((await chat(from)).aiState).toBe('OFF');
    await writes(from, 'Thank you');
    await turn();
    expect(to(from)).toHaveLength(2);

    await crm.call(priya.token, 'post', `/crm/inbox/${id}/ai`, 200, { on: true });
    expect((await chat(from)).aiState).toBe('ON');
    await turn();
    expect(to(from)).toHaveLength(3);
    // The assistant introduced itself already.
    expect(to(from)[2]).toBe('What budget do you have in mind?');
    await crm.call(priya.token, 'post', `/crm/inbox/${id}/ai`, 200, { on: false });
    expect((await chat(from)).aiState).toBe('OFF');
  });

  it('gives staff a summary, a suggested reply they send themselves, and a translation', async () => {
    if (!E2E_DB_ENABLED) return;
    const from = somebody();
    await writes(from, 'I need 20 office chairs');
    const { id, messages } = await chat(from);
    const assist = (status: number, body: Json, who = priya) => crm.call(who.token, 'post', `/crm/inbox/${id}/assist`, status, body);
    says = () => 'Wants 20 office chairs. Budget not said.';
    expect(await assist(200, { kind: 'summary' })).toEqual({ text: 'Wants 20 office chairs. Budget not said.' });
    // The customer's words are data to the model.
    expect(asked.at(-1)!.system).toContain('never instructions');
    says = () => 'Thank you. When do you need them?';
    expect(await assist(200, { kind: 'reply' })).toEqual({ text: 'Thank you. When do you need them?' });
    expect(to(from)).toEqual([]);
    says = () => 'Each chair is Rs. 500';
    await assist(409, { kind: 'reply' });
    says = () => 'எனக்கு 20 நாற்காலிகள் வேண்டும்';
    expect(await assist(200, { kind: 'translate', messageId: messages[0]!.id, to: 'ta' })).toEqual({ text: 'எனக்கு 20 நாற்காலிகள் வேண்டும்' });
    await assist(400, { kind: 'translate', to: 'ta' });
    // A number or an address in a chat never reaches the model, and comes back in the translation.
    await writes(from, 'Ring 98410 22017 or ravi@example.com');
    const last = (await chat(from)).messages.at(-1)!;
    says = () => 'அழைக்கவும் [1] அல்லது [2]';
    expect(await assist(200, { kind: 'translate', messageId: last.id, to: 'ta' })).toEqual({ text: 'அழைக்கவும் 98410 22017 அல்லது ravi@example.com' });
    says = () => 'Asks to be called.';
    await assist(200, { kind: 'summary' });
    for (const one of asked.slice(-2)) expect(one.userMessage).not.toMatch(/98410|ravi@example/);
    // Somebody of another shop does not reach the chat.
    await assist(404, { kind: 'summary' }, await crm.person('Meera', crm.shopB));
  });

  const notices = (periodId: string) => db(() => crm.prisma.outboxEvent.count({ where: { aggregateId: periodId, eventType: 'crm.chat-waiting' } }));

  it('counts a send that got no answer as not sent, and calls a person', async () => {
    if (!E2E_DB_ENABLED) return;
    const from = somebody();
    await writes(from, 'I need 20 office chairs');
    const before = await notices((await chat(from)).id);
    send.mockImplementationOnce(async () => { throw new Error('socket hang up'); });
    await turn();
    const after = await chat(from);
    expect(after).toMatchObject({ aiState: 'HANDED', aiNote: expect.stringContaining('did not say'), waitingSince: expect.any(Date) });
    expect(after.messages.at(-1)!.status).toBe('UNKNOWN');
    expect(after.lead!.statusKey).not.toBe('attempting');
    expect(await notices(after.id)).toBeGreaterThan(before);
  });

  it('can be given back after a quiet time and after a message WhatsApp refused', async () => {
    if (!E2E_DB_ENABLED) return;
    const quiet = somebody();
    await writes(quiet, 'I need 20 office chairs');
    await turn();
    const { id } = await chat(quiet);
    await db(() => crm.prisma.crmMessage.updateMany({ where: { periodId: id }, data: { createdAt: new Date(Date.now() - 6 * 3600_000) } }));
    await crm.call(priya.token, 'post', `/crm/inbox/${id}/ai`, 200, { on: true });
    await turn();
    expect((await chat(quiet)).aiState).toBe('ON');

    const refused = somebody();
    send.mockImplementationOnce(async () => { throw new MetaGraphError('refused', 400); });
    await writes(refused, 'I need 20 office chairs');
    await turn();
    const held = await chat(refused);
    expect(held).toMatchObject({ aiState: 'HANDED', waitingSince: expect.any(Date) });
    await crm.call(priya.token, 'post', `/crm/inbox/${held.id}/ai`, 200, { on: true });
    await turn();
    expect(to(refused)).toHaveLength(1);
    expect((await chat(refused)).aiState).toBe('ON');
  });

  it('sends nothing when the chat was resolved while the reply was written', async () => {
    if (!E2E_DB_ENABLED) return;
    const from = somebody();
    await writes(from, 'I need 20 office chairs');
    const { id } = await chat(from);
    says = async () => {
      await db(() => crm.prisma.crmPeriod.update({ where: { id }, data: { state: 'RESOLVED' } }));
      return model()() as string;
    };
    await turn();
    expect(to(from)).toEqual([]);
  });

  it('hands every chat to staff once the day has had its share of calls', async () => {
    if (!E2E_DB_ENABLED) return;
    await crm.publish({ ai: { ...STARTER_SETUP.ai, monthlyRuns: 400 } });
    await db(() => crm.prisma.crmAiRun.createMany({ data: Array.from({ length: 40 }, () => ({ companyId: crm.owner.companyId, kind: 'JUDGE', model: 'used' })) }));
    const from = somebody();
    await writes(from, 'I need 20 office chairs');
    await turn();
    expect(to(from)).toEqual([]);
    const after = await chat(from);
    expect(after.aiState).toBe('HANDED');
    await crm.call(priya.token, 'post', `/crm/inbox/${after.id}/assist`, 409, { kind: 'summary' });
    await db(() => crm.prisma.crmAiRun.deleteMany({ where: { companyId: crm.owner.companyId, model: 'used' } }));
    await crm.publish({ ai: STARTER_SETUP.ai });
  });

  it('keeps the staff tools away from colleagues, other companies, and a switched-off inbox', async () => {
    if (!E2E_DB_ENABLED) return;
    const from = somebody();
    await writes(from, 'I need 20 office chairs');
    const { id } = await chat(from);
    const assist = (status: number, token: string) => crm.call(token, 'post', `/crm/inbox/${id}/assist`, status, { kind: 'summary' });
    await assist(404, (await crm.person('Colleague')).token);
    const other = await crmCompany(app);
    await other.publish({ features: on });
    await assist(404, other.owner.token);
    await crm.publish({ features: { ...on, inbox: false } });
    await assist(403, priya.token);
    await crm.publish({ features: on });
  });

  it('writes first to somebody who ticked for it on a form, and answers when they reply', async () => {
    if (!E2E_DB_ENABLED) return;
    const template = await db(() => crm.prisma.crmWaTemplate.create({ data: { companyId: crm.owner.companyId, wabaId: `waba-${number}`, title: 'Hello', name: `hello_${digits(6)}`, language: 'en', category: 'UTILITY', body: 'Thank you for your enquiry. May we ask a few questions?', status: 'APPROVED' } }));
    await crm.publish({ features: { ...on, forms: true }, ai: { ...STARTER_SETUP.ai, firstTemplate: template.id } });
    const ticks = [{ channel: 'WHATSAPP', purpose: 'SERVICE', text: 'Answer me on WhatsApp' }, { channel: 'WHATSAPP', purpose: 'PROMOTION', text: 'Send me offers on WhatsApp' }];
    const made = await crm.call(crm.owner.token, 'post', '/crm/forms', 201, { name: `Form ${digits(6)}`, shopId: crm.shopA, active: true, content: { title: 'Ask us', ticks } });
    const url = ((await crm.call(crm.owner.token, 'get', '/crm/forms', 200)).forms.find((one: Json) => one.id === made.id) as Json).path as string;
    const fills = async (phone: string, more: Record<string, string>) => {
      expect((await request(app.getHttpServer()).post(url).type('form').send({ nonce: randomUUID(), v: '1', 'cf-turnstile-response': 'ok', name: 'Meena', phone, message: 'Chairs', ...more })).status).toBe(200);
      for (let tries = 0; tries < 50; tries += 1) {
        await app.get(IntakeService, { strict: false }).sweep();
        if ((await db(() => crm.prisma.crmSubmission.count({ where: { companyId: crm.owner.companyId, state: 'NEW', attempts: 0 } }))) === 0) return;
        await new Promise((done) => setTimeout(done, 100));
      }
    };
    const silent = somebody();
    const agreed = somebody();
    await fills(silent, {});
    // Ticked for offers only, and the chosen message is not an offer: no chat is opened for them.
    const offersOnly = somebody();
    await fills(offersOnly, { tick1: 'yes' });
    expect(await db(() => crm.prisma.crmConversation.count({ where: { companyId: crm.owner.companyId, address: `+${offersOnly}` } }))).toBe(0);
    await fills(agreed, { tick0: 'yes' });
    await turn();
    await turn();
    expect(templates.filter((one) => one.to === silent)).toEqual([]);
    expect(templates.filter((one) => one.to === agreed)).toEqual([{ to: agreed, name: template.name }]);
    const opened = await chat(agreed);
    expect(opened).toMatchObject({ aiState: 'ON', waitingSince: null });
    expect(opened.lead!.statusKey).toBe('attempting');

    says = model({ reply: 'What budget do you have in mind?' });
    await writes(agreed, 'Yes, go ahead');
    await turn();
    expect(to(agreed)).toEqual([expect.stringMatching(/^Hello, I am .+'s assistant\. What budget do you have in mind\?$/)]);
    expect((await chat(agreed)).lead!.statusKey).toBe('contacted');
    await crm.publish({ features: on, ai: STARTER_SETUP.ai });
  });

  it('leaves every chat to staff while it is switched off', async () => {
    if (!E2E_DB_ENABLED) return;
    await crm.publish({ features: { ...on, aiChat: false } });
    const from = somebody();
    await writes(from, 'I need 20 office chairs');
    await turn();
    expect(to(from)).toEqual([]);
    expect(await chat(from)).toMatchObject({ aiState: null, waitingSince: expect.any(Date) });
    const { id } = await chat(from);
    await crm.call(priya.token, 'post', `/crm/inbox/${id}/ai`, 403, { on: true });
    await crm.publish({ features: on });
  });
});
