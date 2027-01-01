import { randomUUID } from 'node:crypto';
import { Script } from 'node:vm';
import { BadRequestException, type INestApplication } from '@nestjs/common';
import request = require('supertest');
import { stoppedInCrm } from '../src/common/contact/crm-stops';
import * as turnstile from '../src/common/security/turnstile';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { CHAT_LIMITS } from '../src/modules/crm/site-chat/public-chat.service';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

const SITE = 'https://www.chairs.test';
const ON = { ...STARTER_SETUP.features, inbox: true, siteChat: true };

/** The chat box on a shop's own website (#1175). Cloudflare is not asked. */
describe('the website chat box (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let [priya, meera] = [] as unknown as Person[];
  let asked: jest.SpyInstance;
  const saved: Record<string, string | undefined> = {};
  const limits = { ...CHAT_LIMITS };
  jest.setTimeout(240_000);

  const db = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const web = () => request(app.getHttpServer());
  const digits = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
  const as = (who: { token: string }, method: 'get' | 'post' | 'put', path: string, status = 200, body?: Json) => crm.call(who.token, method, `/crm${path}`, status, body);
  const box = (more: Json = {}): Json => ({ name: 'Main website', shopId: crm.shopA, active: true, colour: '#1D4ED8', greeting: 'Ask us anything', consent: 'The shop may answer me about this.', origins: [`${SITE}/contact`], ...more });
  const make = async (more: Json = {}) => {
    const { id } = await as(crm.owner, 'post', '/site-chats', 201, box(more));
    const made = (await as(crm.owner, 'get', '/site-chats')).boxes.find((one: Json) => one.id === id);
    return { ...made, url: (made.path as string).replace('/box.js', '') } as Json & { id: string; url: string };
  };
  const first = (more: Json = {}): Json => ({ name: 'Ravi', phone: digits(), email: '', text: 'Do you have teak chairs?', consent: 'yes', check: 'ok', ...more });
  const start = async (url: string, body: Json, status = 200): Promise<Json> => {
    const answer = await web().post(`${url}/start`).send(body);
    expect({ status: answer.status, body: answer.body }).toMatchObject({ status });
    return answer.body.data ?? answer.body;
  };
  const write = async (url: string, token: string, text: string, status = 200, id = randomUUID()): Promise<Json> => {
    const answer = await web().post(`${url}/messages`).set('x-chat-token', token).send({ text, id });
    expect({ status: answer.status, body: answer.body }).toMatchObject({ status });
    return answer.body.data ?? answer.body;
  };
  const read = async (url: string, token: string, status = 200): Promise<Json[]> => {
    const answer = await web().get(`${url}/messages`).set('x-chat-token', token);
    expect({ status: answer.status, body: answer.body }).toMatchObject({ status });
    return answer.body.data?.messages;
  };
  /** The chat as the owner sees it. */
  const chatOf = async (name: string): Promise<Json> => {
    const [row] = (await as(crm.owner, 'get', `/inbox?q=${encodeURIComponent(name)}`)).items;
    return as(crm.owner, 'get', `/inbox/${row.id}`);
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [key, value] of Object.entries({ TURNSTILE_SITE_KEY: 'site-key', TURNSTILE_SECRET_KEY: 'secret-key' })) { saved[key] = process.env[key]; process.env[key] = value; }
    app = await createE2eApp();
    asked = jest.spyOn(turnstile, 'verifyTurnstile').mockResolvedValue(undefined);
    crm = await crmCompany(app);
    [priya, meera] = [await crm.person('Priya'), await crm.person('Meera', crm.shopB)];
    await crm.publish({ features: ON });
  });
  afterEach(() => { Object.assign(CHAT_LIMITS, limits); });
  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    if (app) await app.close();
  });

  it('shows its button and its page only on the websites of the shop, and tells nothing of the company', async () => {
    if (!E2E_DB_ENABLED) return;
    const made = await make({ greeting: '<b>Hello</b>', origins: ['www.chairs.test', SITE] });
    expect(made).toMatchObject({ origins: [SITE], colour: '#1d4ed8', chats: 0 });
    const script = await web().get(made.path).set('referer', `${SITE}/`).expect(200);
    expect(script.headers['content-type']).toContain('javascript');
    expect(script.text).toContain("createElement('iframe')");
    for (const secret of [crm.owner.companyId, crm.shopA, made.id, 'secret-key', 'Ask us']) expect(script.text).not.toContain(secret);
    expect((await web().get(made.path).set('referer', 'https://evil.test/').expect(200)).text).not.toContain('iframe');
    expect((await web().get('/api/v1/public/crm/chat/nobody/box.js').expect(200)).text).not.toContain('iframe');

    const page = await web().get(made.url).set('sec-fetch-dest', 'iframe').expect(200);
    const policy = page.headers['content-security-policy'];
    expect(policy).toContain(`frame-ancestors ${SITE}`);
    expect(policy).not.toContain('unsafe');
    expect(policy).not.toContain('*');
    expect(page.headers['x-frame-options']).toBeUndefined();
    expect(page.text).toContain('&lt;b&gt;Hello&lt;/b&gt;');
    for (const secret of [crm.owner.companyId, crm.shopA, made.id, 'secret-key']) expect(page.text).not.toContain(secret);
    // Opened by itself it stands on no website of the shop.
    await web().get(made.url).set('sec-fetch-dest', 'document').expect(403);
    await web().get('/api/v1/public/crm/chat/nobody').expect(404);
    // Both programs of the page are well formed.
    for (const program of [script.text, /<script nonce="[^"]+">([\s\S]+?)<\/script>/.exec(page.text)![1]!]) expect(() => new Script(program)).not.toThrow();
  });

  it('lands in the inbox of the shop as a lead, and goes to and fro', async () => {
    if (!E2E_DB_ENABLED) return;
    const made = await make();
    const body = first({ name: 'Asha Website', text: 'Teak for Asha?' });
    const { token, messages } = await start(made.url, body);
    expect(asked).toHaveBeenLastCalledWith(expect.anything(), 'ok');
    expect(messages).toMatchObject([{ from: 'visitor', text: 'Teak for Asha?' }]);

    const chat = await chatOf('Asha Website');
    expect(chat).toMatchObject({ channel: 'WEBSITE', phone: `+91${body.phone}`, shop: { id: crm.shopA }, lead: { sourceKey: 'website', need: 'Teak for Asha?' }, blocked: null, windowEndsAt: null });
    expect(chat.waitingSince).not.toBeNull();
    expect(chat.messages[0]).toMatchObject({ direction: 'NOTE', body: expect.stringContaining('Nobody has checked') });
    expect(JSON.stringify(chat)).not.toContain(token);
    // Somebody of another shop sees nothing of it.
    await as(meera, 'get', `/inbox/${chat.id}`, 404);
    const stored = await db(() => crm.prisma.crmConversation.findFirstOrThrow({ where: { channel: 'WEBSITE', account: made.id } }));
    expect(stored.visitorHash).not.toBe(token);

    const sent = await as(crm.owner, 'post', `/inbox/${chat.id}/messages`, 200, { text: 'Yes, two kinds', key: randomUUID() });
    expect(sent).toMatchObject({ status: 'SENT', error: null });
    await as(crm.owner, 'post', `/inbox/${chat.id}/notes`, 200, { note: 'Do not give a discount' });
    const seen = await read(made.url, token);
    expect(seen.map((one) => [one.from, one.text])).toEqual([['visitor', 'Teak for Asha?'], ['shop', 'Yes, two kinds']]);
    expect(Object.keys(seen[1]!).sort()).toEqual(['at', 'from', 'id', 'text']);
    expect((await chatOf('Asha Website')).messages.find((one: Json) => one.direction === 'OUT')).toMatchObject({ status: 'DELIVERED' });

    // The same message twice, after a lost answer.
    const id = randomUUID();
    await write(made.url, token, 'How much?', 200, id);
    expect((await write(made.url, token, 'How much?', 200, id)).messages).toHaveLength(3);
    expect((await as(crm.owner, 'get', '/site-chats')).boxes.find((one: Json) => one.id === made.id).chats).toBe(1);
    const refused = await request(app.getHttpServer()).post(`/api/v1/crm/inbox/${chat.id}/files`).set('Authorization', `Bearer ${crm.owner.token}`).field('key', randomUUID()).attach('file', Buffer.from('hello'), 'a.txt');
    expect(refused.status).toBe(400);
  });

  it('opens a chat only to the browser that started it', async () => {
    if (!E2E_DB_ENABLED) return;
    const [made, second] = [await make(), await make({ name: 'Second' })];
    const phone = digits();
    const mine = await start(made.url, first({ name: 'Same Number', phone, text: 'My secret question' }));
    // Somebody else types the same number: a chat of their own, and nothing of the first.
    const theirs = await start(made.url, first({ name: 'Somebody Else', phone, email: 'other@example.com', text: 'Who am I?' }));
    expect(theirs.messages).toHaveLength(1);
    expect((await read(made.url, theirs.token)).map((one) => one.text)).toEqual(['Who am I?']);
    for (const wrong of ['', 'x', 'a'.repeat(43), `${mine.token}x`]) await read(made.url, wrong, 404);
    await read(second.url, mine.token, 404);
    await write(made.url, 'a'.repeat(43), 'Hello', 404);
    // What was typed stays a note for staff. The person who is known keeps their name and gets no other address.
    const person = await db(() => crm.prisma.crmContactPoint.findFirstOrThrow({ where: { companyId: crm.owner.companyId, value: `+91${phone}` }, include: { person: { include: { contacts: true, contactPoints: true } } } }));
    expect(person.person.contactPoints).toHaveLength(1);
    expect(person.person.contacts).toMatchObject([{ name: 'Same Number', email: null }]);
  });

  it('asks for what it needs, and takes nothing from a program', async () => {
    if (!E2E_DB_ENABLED) return;
    const made = await make({ name: 'Careful' });
    const wrong: [Json, RegExp][] = [[{ name: ' ' }, /name/], [{ phone: 'abc' }, /phone number/], [{ phone: '', email: '' }, /phone number or an email/], [{ email: 'no' }, /email address/], [{ text: ' ' }, /question/], [{ consent: undefined }, /tick/], [{ consent: 'no' }, /tick/]];
    const kept = () => db(() => crm.prisma.crmConversation.count({ where: { account: made.id } }));
    for (const [more, says] of wrong) expect((await start(made.url, first(more))).error).toMatch(says);
    asked.mockRejectedValueOnce(new BadRequestException('no'));
    expect((await start(made.url, first())).error).toMatch(/person/);
    // A field nobody sees was filled in.
    expect(await start(made.url, first({ website: 'https://spam.test' }))).toMatchObject({ messages: [] });
    expect(await kept()).toBe(0);

    CHAT_LIMITS.startsAnHour = 1;
    const { token } = await start(made.url, first({ name: 'Only One' }));
    await start(made.url, first(), 429);
    CHAT_LIMITS.messagesAnHour = 2;
    await write(made.url, token, 'Again');
    await write(made.url, token, 'And again', 429);
  });

  it('is left alone after a stop, which counts for this chat only', async () => {
    if (!E2E_DB_ENABLED) return;
    const made = await make();
    const phone = digits();
    const { token } = await start(made.url, first({ name: 'Stops', phone }));
    await write(made.url, token, 'STOP');
    const chat = await chatOf('Stops');
    expect(chat.blocked).toBe('STOPPED');
    expect(await as(crm.owner, 'post', `/inbox/${chat.id}/messages`, 409, { text: 'But', key: randomUUID() })).toMatchObject({ code: 'STOPPED' });
    // Whoever really has the number did not say it.
    expect(await db(() => stoppedInCrm(crm.prisma, crm.owner.companyId, 'WHATSAPP', `+91${phone}`))).toBe(false);
    await write(made.url, token, 'One more question');
    expect((await chatOf('Stops')).blocked).toBeNull();
    await as(crm.owner, 'post', `/inbox/${chat.id}/messages`, 200, { text: 'Gladly', key: randomUUID() });
  });

  it('is handed to another shop, which then answers in the same box', async () => {
    if (!E2E_DB_ENABLED) return;
    const made = await make();
    const { token } = await start(made.url, first({ name: 'Moves' }));
    const chat = await chatOf('Moves');
    await as(crm.owner, 'post', `/inbox/${chat.id}/handover`, 200, { shopId: crm.shopB });
    await write(made.url, token, 'Are you the other shop?');
    const moved = (await as(crm.owner, 'get', '/inbox?q=Moves')).items.find((one: Json) => one.shop?.id === crm.shopB);
    await as(crm.owner, 'post', `/inbox/${moved.id}/messages`, 200, { text: 'Yes we are', key: randomUUID() });
    expect((await read(made.url, token)).map((one) => one.text)).toEqual(['Do you have teak chairs?', 'Are you the other shop?', 'Yes we are']);
  });

  it('is set up by whoever may change the setup, and shut as soon as anything it needs is off', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [method, path] of [['get', ''], ['post', ''], ['put', `/${randomUUID()}`]] as const) await as(priya, method, `/site-chats${path}`, 403, method === 'get' ? undefined : box());
    for (const wrong of [{ origins: ['https://*.chairs.test'] }, { origins: [] }, { colour: 'red;}' }, { consent: 'ok' }]) await as(crm.owner, 'post', '/site-chats', 400, box(wrong));
    await as(crm.owner, 'post', '/site-chats', 403, box({ shopId: randomUUID() }));
    await as(crm.owner, 'put', `/site-chats/${randomUUID()}`, 404, box());
    const made = await make();
    const { token } = await start(made.url, first());
    await as(crm.owner, 'put', `/site-chats/${made.id}`, 200, box({ active: false }));
    await read(made.url, token, 404);
    await as(crm.owner, 'put', `/site-chats/${made.id}`, 200, box());
    await read(made.url, token);
    for (const off of ['siteChat', 'inbox'] as const) {
      await crm.publish({ features: { ...ON, [off]: false, ...(off === 'inbox' ? { siteChat: false } : {}) } });
      await read(made.url, token, 404);
      await start(made.url, first(), 404);
    }
    expect(await as(crm.owner, 'get', '/site-chats', 403)).toMatchObject({ code: 'CRM_FEATURE_OFF' });
    await crm.publish({ features: ON });
    await read(made.url, token);
  });
});
