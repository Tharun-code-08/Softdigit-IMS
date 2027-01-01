import { createHmac, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import request = require('supertest');
import { encryptSecret, getSmtpCredentialsKey } from '../src/common/crypto/secret-cipher';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ArrivalService } from '../src/modules/crm/inbox/arrival.service';
import { InboxController } from '../src/modules/crm/inbox/inbox.controller';
import { InboxService } from '../src/modules/crm/inbox/inbox.service';
import { WaCaptureService } from '../src/modules/crm/inbox/wa-capture.service';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { MetaGraphClient, MetaGraphError } from '../src/modules/whatsapp-business/meta-graph.client';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

const APP_SECRET = 'e2e-inbox-secret';
const digits = (length: number) => String(Math.floor(Math.random() * 10 ** length)).padStart(length, '0');
/** A mobile number of a person, as Meta names it: country code, no plus. */
const somebody = () => `919${digits(9)}`;

/** Messages to a company's own WhatsApp number (#1092). Meta is never called. */
describe('the CRM inbox (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let arun: Person;
  let meera: Person;
  let number: string;
  const sent: Array<{ to: string; body: string; type: string }> = [];
  let nextSend: (() => Promise<string>) | null = null;
  const saved: Record<string, string | undefined> = {};
  jest.setTimeout(240_000);

  const inCompany = <T>(company: CrmCompany, work: () => Promise<T>) => TenantContext.run({ companyId: company.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const db = <T>(work: () => Promise<T>) => inCompany(crm, work);

  /** The company's own number, connected. */
  async function connect(company: CrmCompany): Promise<string> {
    const phoneNumberId = `11${digits(13)}`;
    await inCompany(company, () => company.prisma.channelAccount.create({ data: { companyId: company.owner.companyId, channel: 'WHATSAPP', provider: 'meta', businessAccountId: `waba-${phoneNumberId}`, phoneNumberId, displayPhone: '+91 90000 00000', verifiedName: 'E2E', accessToken: encryptSecret('own-token', getSmtpCredentialsKey()), status: 'ACTIVE' } }));
    return phoneNumberId;
  }

  /** Posts to the webhook exactly as Meta does: no sign-in, a signed raw body. */
  async function fromMeta(value: Json, on = number) {
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: on }, ...value } }] }] });
    const signature = `sha256=${createHmac('sha256', APP_SECRET).update(body).digest('hex')}`;
    return request(app.getHttpServer()).post('/api/v1/agent-platform/whatsapp/webhook').set('Content-Type', 'application/json').set('x-hub-signature-256', signature).send(body);
  }
  const message = (from: string, text: string, more: Json = {}) => ({ id: `wamid.${randomUUID()}`, from, type: 'text', text: { body: text }, timestamp: String(Math.floor(Date.now() / 1000)), ...more });
  async function writes(from: string, text: string, name = 'Ravi', on = number, more: Json = {}) {
    const one = message(from, text, more);
    expect((await fromMeta({ contacts: [{ wa_id: from, profile: { name } }], messages: [one] }, on)).status).toBe(200);
    return one;
  }
  const leadsOf = (from: string, company = crm) => inCompany(company, () => company.prisma.crmLead.findMany({ where: { companyId: company.owner.companyId, person: { contactPoints: { some: { value: `+${from}` } } } }, include: { periods: true } }));
  const chatOf = async (from: string) => {
    const period = await db(() => crm.prisma.crmPeriod.findFirstOrThrow({ where: { conversation: { address: `+${from}` }, endedAt: null } }));
    return period.id;
  };
  const read = (who: Person | { token: string }, id: string, status = 200) => crm.call(who.token, 'get', `/crm/inbox/${id}`, status);
  const say = (who: { token: string }, id: string, text: string, status = 200, key = randomUUID()) => crm.call(who.token, 'post', `/crm/inbox/${id}/messages`, status, { text, key });
  const inboxOn = (company = crm, more: Json = {}) => company.publish({ features: { ...STARTER_SETUP.features, inbox: true }, assignment: [], ...more });

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [key, value] of Object.entries({ WHATSAPP_APP_SECRET: APP_SECRET, SMTP_CREDENTIALS_KEY: 'e2e-credentials-key-for-inbox' })) { saved[key] = process.env[key]; process.env[key] = value; }
    app = await createE2eApp();
    const graph = app.get(MetaGraphClient, { strict: false });
    const send = async (to: string, body: string, type: string) => {
      if (nextSend) { const wanted = nextSend; nextSend = null; return wanted(); }
      sent.push({ to, body, type });
      return `wamid.out-${randomUUID()}`;
    };
    jest.spyOn(graph, 'sendText').mockImplementation((_n, _t, to, body) => send(to, body, 'text'));
    jest.spyOn(graph, 'sendList').mockImplementation(async (_n, _t, to, text, _b, rows) => { sent.push({ to, body: `${text} ${rows.map((row) => row.title).join(' / ')}`, type: rows.map((row) => row.id).join(' ') }); });
    const media = await import('../src/modules/whatsapp-intake/intake-graph');
    jest.spyOn(media.IntakeGraph.prototype, 'downloadMedia').mockResolvedValue({ buffer: Buffer.from('MZ program'), mimeType: 'application/pdf' });
    jest.spyOn(graph, 'uploadMedia').mockResolvedValue('media-1');
    jest.spyOn(graph, 'sendMedia').mockImplementation((_n, _t, to, type) => send(to, '', type));
    crm = await crmCompany(app);
    [priya, arun, meera] = [await crm.person('Priya'), await crm.person('Arun'), await crm.person('Meera', crm.shopB)];
    number = await connect(crm);
    await inboxOn(crm, { assignment: [{ shopIds: [crm.shopA], cities: [], productGroups: [], userIds: [priya.id] }], whatsapp: { ...STARTER_SETUP.whatsapp, shopId: crm.shopA } });
  });
  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    if (app) await app.close();
  });

  describe('arriving', () => {
    it('keeps nothing for a company without the inbox, and needs a signature', async () => {
      if (!E2E_DB_ENABLED) return;
      const quiet = await crmCompany(app);
      const theirs = await connect(quiet);
      const from = somebody();
      expect((await fromMeta({ messages: [message(from, 'Hello')] }, theirs)).status).toBe(200);
      expect(await inCompany(quiet, () => quiet.prisma.crmInbound.count({ where: { companyId: quiet.owner.companyId } }))).toBe(0);
      expect(await leadsOf(from, quiet)).toEqual([]);
      const unsigned = await request(app.getHttpServer()).post('/api/v1/agent-platform/whatsapp/webhook').set('x-hub-signature-256', 'sha256=00').send({ entry: [] });
      expect(unsigned.status).toBe(401);
    });

    it('makes one lead of an unknown number, however often Meta delivers it', async () => {
      if (!E2E_DB_ENABLED) return;
      const from = somebody();
      const first = message(from, 'Is the teak table there?');
      for (let i = 0; i < 2; i += 1) expect((await fromMeta({ contacts: [{ wa_id: from, profile: { name: 'Ravi Kumar' } }], messages: [first] })).status).toBe(200);
      // An older message that comes late joins the same chat.
      await writes(from, 'Hello', 'Ravi Kumar', number, { timestamp: String(Math.floor(Date.now() / 1000) - 60) });
      const leads = await leadsOf(from);
      expect(leads).toHaveLength(1);
      expect(leads[0]).toMatchObject({ shopId: crm.shopA, sourceKey: 'whatsapp', need: 'Is the teak table there?', statusKey: 'assigned', ownerId: priya.id, createdById: null });
      const chat = await read(priya, await chatOf(from));
      expect(chat.messages.map((one: Json) => one.body)).toEqual(['Hello', 'Is the teak table there?']);
      expect(chat).toMatchObject({ name: 'Ravi Kumar', phone: `+${from}`, blocked: null, owner: { id: priya.id }, lead: { id: leads[0].id } });
    });

    it('tells in the counts of another message in a chat that waits already', async () => {
      if (!E2E_DB_ENABLED) return;
      const from = somebody();
      const counts = () => crm.call(crm.owner.token, 'get', '/crm/inbox/summary', 200);
      await writes(from, 'Do you have chairs?');
      const before = await counts();
      await writes(from, 'Twenty of them');
      expect(await counts()).toEqual({ ...before, messagesThisMonth: before.messagesThisMonth + 1 });
    });

    it('loses nothing when the work fails: the sweep takes it up', async () => {
      if (!E2E_DB_ENABLED) return;
      const from = somebody();
      const failing = jest.spyOn(app.get(ArrivalService, { strict: false }), 'receive').mockRejectedValueOnce(new Error('database away'));
      await writes(from, 'I want two chairs');
      expect(await leadsOf(from)).toEqual([]);
      failing.mockRestore();
      await app.get(WaCaptureService, { strict: false }).sweep(new Date(Date.now() + 120_000));
      expect(await leadsOf(from)).toHaveLength(1);
    });

    it('a customer asking about an order is a chat and no lead, until somebody says so', async () => {
      if (!E2E_DB_ENABLED) return;
      const from = somebody();
      await db(() => crm.prisma.customer.create({ data: { shopId: crm.shopA, customerCode: `C-${from}`, customerName: 'GK Traders', phone: `+91 ${from.slice(2, 7)} ${from.slice(7)}`, createdById: crm.owner.user.id } }));
      await writes(from, 'Where is my order?', 'GK');
      expect(await leadsOf(from)).toEqual([]);
      const id = await chatOf(from);
      await crm.call(crm.owner.token, 'post', `/crm/inbox/${id}/lead`, 200);
      await crm.call(crm.owner.token, 'post', `/crm/inbox/${id}/lead`, 200);
      expect(await leadsOf(from)).toMatchObject([{ need: 'Where is my order?', sourceKey: 'whatsapp' }]);
    });

    it('staff, reactions and stop words make no lead; a stop counts for an unknown person', async () => {
      if (!E2E_DB_ENABLED) return;
      const staff = somebody();
      await db(() => crm.prisma.whatsAppDevice.create({ data: { userId: arun.id, companyId: crm.owner.companyId, phoneNumber: `+${staff}` } }));
      await writes(staff, 'bill', 'Arun');
      const [reacting, stopping] = [somebody(), somebody()];
      await writes(reacting, '', 'R', number, { type: 'reaction' });
      await writes(stopping, 'STOP', 'S');
      for (const from of [staff, reacting, stopping]) expect(await leadsOf(from)).toEqual([]);
      const id = await chatOf(stopping);
      expect(await read(crm.owner, id)).toMatchObject({ blocked: 'STOPPED' });
      expect(await say(crm.owner, id, 'Still there?', 409)).toMatchObject({ code: 'STOPPED' });
      await writes(stopping, 'start', 'S');
      expect(await read(crm.owner, id)).toMatchObject({ blocked: null });
      // A plain yes, cancel or end is an answer in a chat, not about messages.
      for (const word of ['cancel', 'end', 'yes']) await writes(stopping, word, 'S');
      expect(await read(crm.owner, id)).toMatchObject({ blocked: null });
    });

    it('a new chat of a company with several shops and no rule waits in the company list, and its managers are told', async () => {
      if (!E2E_DB_ENABLED) return;
      const other = await crmCompany(app);
      const theirs = await connect(other);
      await inboxOn(other);
      const from = somebody();
      await writes(from, 'Do you have beds?', 'Sita', theirs);
      expect(await leadsOf(from, other)).toMatchObject([{ shopId: null, ownerId: null }]);
      expect((await other.call(other.owner.token, 'get', '/crm/inbox?view=unassigned', 200)).items).toHaveLength(1);
      const told = await inCompany(other, () => other.prisma.outboxEvent.findMany({ where: { companyId: other.owner.companyId, eventType: 'crm.chat-waiting' } }));
      expect(told.map((one) => (one.payload as Json).userId)).toEqual([other.owner.user.id]);
    });
  });

  describe('which branch', () => {
    it('asks a new person once, and the chat and its lead go to the shop they tap', async () => {
      if (!E2E_DB_ENABLED) return;
      const other = await crmCompany(app);
      const theirs = await connect(other);
      await inboxOn(other, { whatsapp: { ...STARTER_SETUP.whatsapp, askBranch: true } });
      const from = somebody();
      const before = sent.length;
      await writes(from, 'Do you have beds?', 'Sita', theirs);
      await writes(from, 'Hello?', 'Sita', theirs);
      expect(sent.slice(before)).toEqual([{ to: from, body: expect.stringContaining('Which branch'), type: expect.stringContaining(`crm:branch:${other.shopB}`) }]);
      await writes(from, '', 'Sita', theirs, { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: `crm:branch:${other.shopB}`, title: 'Second' } } });
      const leads = await leadsOf(from, other);
      expect(leads).toMatchObject([{ shopId: other.shopB, need: 'Do you have beds?' }]);
      expect(leads[0].periods).toMatchObject([{ shopId: other.shopB }]);
    });

    it('a manager gives a chat that waits to a shop: the same chat and lead, not new ones', async () => {
      if (!E2E_DB_ENABLED) return;
      const other = await crmCompany(app);
      const theirs = await connect(other);
      await inboxOn(other);
      const from = somebody();
      await writes(from, 'A table please', 'Uma', theirs);
      const [waiting] = (await other.call(other.owner.token, 'get', '/crm/inbox', 200)).items;
      await other.call(other.owner.token, 'post', `/crm/inbox/${waiting.id}/handover`, 200, { shopId: other.shopA });
      expect((await other.call(other.owner.token, 'get', `/crm/inbox/${waiting.id}`, 200))).toMatchObject({ shop: { id: other.shopA }, handedOver: false, earlier: null });
      expect(await leadsOf(from, other)).toMatchObject([{ shopId: other.shopA, need: 'A table please' }]);
    });
  });

  describe('what the review found', () => {
    const capture = () => app.get(WaCaptureService, { strict: false });
    const chats = (from: string) => db(() => crm.prisma.crmConversation.count({ where: { address: `+${from}` } }));

    it('keeps what staff and the document engine got out of the chats', async () => {
      if (!E2E_DB_ENABLED) return;
      const [staff, sender, billed] = [somebody(), somebody(), somebody()];
      await db(() => crm.prisma.employee.create({ data: { companyId: crm.owner.companyId, name: 'Kumar', employeeCode: `K${staff}`, shopId: crm.shopA, phone: `+91 ${staff.slice(2, 7)} ${staff.slice(7)}`, joiningDate: new Date('2026-01-01') } as never }));
      await db(() => crm.prisma.whatsAppIntakeSender.create({ data: { companyId: crm.owner.companyId, phoneNumber: sender, kind: 'STAFF', userId: priya.id } }));
      for (const from of [staff, sender]) await writes(from, 'purchase bill', 'Staff');
      const one = message(billed, 'receipt');
      await capture().save(number, { messages: [one] } as never);
      await capture().skip(crm.owner.companyId, new Set([one.id]));
      await capture().process(crm.owner.companyId);
      expect([await chats(staff), await chats(sender), await chats(billed)]).toEqual([0, 0, 0]);
    });

    it('a stop still counts after the number of the lead was corrected', async () => {
      if (!E2E_DB_ENABLED) return;
      const from = somebody();
      await writes(from, 'I want a sofa', 'Devi');
      await writes(from, 'STOP', 'Devi');
      const [lead] = await leadsOf(from);
      await crm.call(priya.token, 'patch', `/crm/leads/${lead.id}`, 200, { phone: `9${digits(9)}` });
      expect(await say(priya, await chatOf(from), 'Still there?', 409)).toMatchObject({ code: 'STOPPED' });
    });

    it('start allows answers again, and gives no permission for offers', async () => {
      if (!E2E_DB_ENABLED) return;
      const from = somebody();
      await writes(from, 'A shelf please', 'Ira');
      await writes(from, 'STOP', 'Ira');
      await writes(from, 'START', 'Ira');
      const chat = await read(priya, await chatOf(from));
      expect(chat.blocked).toBeNull();
      expect(chat.permissions.map((one: Json) => [one.purpose, one.state])).toEqual([['ENQUIRY', 'YES'], ['PROMOTION', 'NO']]);
    });

    it("does not show or move a colleague's lead through the chat", async () => {
      if (!E2E_DB_ENABLED) return;
      const from = somebody();
      await db(() => crm.prisma.customer.create({ data: { shopId: crm.shopA, customerCode: `C-${from}`, customerName: 'Old Friend', phone: from.slice(2), createdById: crm.owner.user.id } }));
      await writes(from, 'Hello', 'Old Friend');
      const id = await chatOf(from);
      await db(() => crm.prisma.crmPeriod.update({ where: { id }, data: { ownerId: priya.id } }));
      const theirs = await crm.lead(arun.token, { name: 'Old Friend', phone: from.slice(2), need: 'Arun sells a wardrobe' });
      await writes(from, 'And a price please', 'Old Friend');
      expect(JSON.stringify(await read(priya, id))).not.toMatch(/Arun sells/);
      // Linked by hand in the data: still neither shown nor taken along.
      await db(() => crm.prisma.crmPeriod.update({ where: { id }, data: { leadId: theirs.id } }));
      expect(JSON.stringify(await read(priya, id))).not.toMatch(/Arun sells/);
      expect(JSON.stringify(await crm.call(priya.token, 'get', '/crm/inbox', 200))).not.toMatch(/Arun sells/);
      await crm.call(priya.token, 'post', `/crm/inbox/${id}/owner`, 200, { ownerId: null });
      expect((await db(() => crm.prisma.crmLead.findUniqueOrThrow({ where: { id: theirs.id } }))).ownerId).toBe(arun.id);
    });

    it('takes a message with an emoji at the cut, or a nul character, like any other', async () => {
      if (!E2E_DB_ENABLED) return;
      const from = somebody();
      await writes(from, `${'a'.repeat(199)}\u{1F600}${'b'.repeat(400)}\u0000`, `${'n'.repeat(119)}\u{1F600}`);
      expect(await leadsOf(from)).toHaveLength(1);
    });

    it('waits longer after each failure, and drops a report that belongs to nothing', async () => {
      if (!E2E_DB_ENABLED) return;
      const from = somebody();
      const failing = jest.spyOn(app.get(ArrivalService, { strict: false }), 'receive').mockRejectedValue(new Error('database away'));
      const one = await writes(from, 'A lamp', 'L');
      for (let i = 0; i < 6; i += 1) await capture().sweep();
      expect((await db(() => crm.prisma.crmInbound.findFirstOrThrow({ where: { externalId: one.id } }))).attempts).toBe(1);
      failing.mockRestore();
      // Ticks of documents and of our own list match no chat message: nothing is kept for them.
      await fromMeta({ statuses: [{ id: 'wamid.a-document', status: 'delivered' }] });
      expect(await db(() => crm.prisma.crmInbound.count({ where: { externalId: { startsWith: 'status:wamid.a-document' } } }))).toBe(0);
    });

    it('keeps no program a stranger sends, and reports a sent file as sent when keeping it fails', async () => {
      if (!E2E_DB_ENABLED) return;
      const from = somebody();
      await writes(from, 'Look at this', 'X');
      await writes(from, '', 'X', number, { type: 'document', document: { id: 'media-exe', filename: 'bill.exe', mime_type: 'application/pdf' } });
      const id = await chatOf(from);
      await new Promise((resolve) => setTimeout(resolve, 500));
      const theirs = (await read(priya, id)).messages.find((one: Json) => one.kind === 'document');
      await crm.call(priya.token, 'get', `/crm/inbox/${id}/messages/${theirs.id}/file`, 404);
      const keep = jest.spyOn(capture(), 'keep').mockRejectedValueOnce(new Error('storage full'));
      const res = await crm.send(priya.token, 'post', `/crm/inbox/${id}/files`).field('key', randomUUID()).attach('file', Buffer.from('a,b\n1,2'), 'list.csv');
      expect({ status: res.status, body: res.body }).toMatchObject({ status: 200, body: { data: { status: 'SENT' } } });
      keep.mockRestore();
    });

    it('is not for API keys or support', async () => {
      if (!E2E_DB_ENABLED) return;
      const inbox = app.get(InboxService, { strict: false });
      const user = { id: crm.owner.user.id, companyId: crm.owner.companyId, role: 'OWNER', permissions: ['*'], shopId: crm.shopA };
      for (const more of [{ apiKeyId: 'k' }, { supportSessionId: 's' }]) await expect(db(() => inbox.list({ ...user, ...more } as never, {}))).rejects.toThrow('not for');
    });
  });

  describe('approved messages', () => {
    const made: Json[] = [];
    /** What Meta says each approved message is: it may change its mind later. */
    let kind: string | undefined;
    let from: string;
    let id: string;
    beforeAll(async () => {
      if (!E2E_DB_ENABLED) return;
      const graph = app.get(MetaGraphClient, { strict: false });
      jest.spyOn(graph, 'createTemplate').mockImplementation(async (_w, _t, request) => { made.push(request as Json); return { id: `tpl-${made.length}`, status: 'PENDING' }; });
      jest.spyOn(graph, 'templatesNamed').mockImplementation(async (_w, _t, name) => [{ id: 'x', name, status: 'APPROVED', language: 'en', category: kind, rejectedReason: 'NONE' }]);
      jest.spyOn(graph, 'deleteTemplate').mockResolvedValue(undefined);
      jest.spyOn(graph, 'sendTemplate').mockImplementation(async (_n, _t, to, name, _l, components) => { sent.push({ to, body: `${name} ${JSON.stringify(components)}`, type: 'template' }); return `wamid.tpl-${randomUUID()}`; });
      from = somebody();
      await writes(from, 'Is the sofa ready?', 'Nila');
      id = await chatOf(from);
    });
    const template = (more: Json = {}) => ({ title: 'Follow up', language: 'en', category: 'UTILITY', body: 'Hello {{name}}, about your {{item}}. Shall we go on?', ...more });
    const approve = () => db(() => crm.prisma.crmWaTemplate.updateMany({ where: { companyId: crm.owner.companyId }, data: { checkedAt: new Date(0) } }));

    it('is written with blanks, sent to Meta, and usable once Meta approved it, also after 24 hours', async () => {
      if (!E2E_DB_ENABLED) return;
      await crm.call(crm.owner.token, 'post', '/crm/templates', 400, template({ body: '{{name}} hello' }));
      const one = await crm.call(crm.owner.token, 'post', '/crm/templates', 201, template());
      expect(one).toMatchObject({ status: 'PENDING', variables: ['name', 'item'], body: 'Hello {{1}}, about your {{2}}. Shall we go on?' });
      expect(made.at(-1)).toMatchObject({ language: 'en', category: 'UTILITY', components: [{ type: 'BODY', text: one.body, example: { body_text: [['name', 'item']] } }] });
      const send = (values: string[], status: number, key = randomUUID()) => crm.call(priya.token, 'post', `/crm/inbox/${id}/template`, status, { templateId: one.id, values, key });
      expect(await send(['Nila', 'sofa'], 409)).toMatchObject({ code: 'NOT_APPROVED' });
      await approve();
      expect((await crm.call(priya.token, 'get', '/crm/templates', 200)).find((row: Json) => row.id === one.id).status).toBe('APPROVED');
      await db(() => crm.prisma.crmConversation.updateMany({ where: { address: `+${from}` }, data: { lastInboundAt: new Date(Date.now() - 40 * 3600_000) } }));
      await send(['Nila'], 400);
      const key = randomUUID();
      const before = sent.length;
      expect(await send(['Nila', 'sofa'], 200, key)).toMatchObject({ kind: 'template', status: 'SENT', body: 'Hello Nila, about your sofa. Shall we go on?' });
      await send(['Nila', 'sofa'], 200, key);
      expect(sent.slice(before)).toHaveLength(1);
      expect(sent.at(-1)!.body).toContain('"parameters":[{"type":"text","text":"Nila"},{"type":"text","text":"sofa"}]');
    });

    it('sends offers only to who agreed, and nothing after a stop', async () => {
      if (!E2E_DB_ENABLED) return;
      const offer = await crm.call(crm.owner.token, 'post', '/crm/templates', 201, template({ title: 'Festival offer', category: 'MARKETING', body: 'Our Pongal offer is on. Come and see.' }));
      await approve();
      await crm.call(crm.owner.token, 'get', '/crm/templates', 200);
      const send = (status: number) => crm.call(priya.token, 'post', `/crm/inbox/${id}/template`, status, { templateId: offer.id, values: [], key: randomUUID() });
      expect(await send(409)).toMatchObject({ code: 'NO_PERMISSION' });
      const [lead] = await leadsOf(from);
      await crm.call(priya.token, 'post', `/crm/leads/${lead.id}/permissions`, 200, { given: true, agreed: [{ channel: 'WHATSAPP', purpose: 'PROMOTION' }] });
      await send(200);
      await writes(from, 'STOP', 'Nila');
      expect(await send(409)).toMatchObject({ code: 'STOPPED' });
    });

    it('follows the kind Meta gives it now, and a stop for service messages', async () => {
      if (!E2E_DB_ENABLED) return;
      const phone = somebody();
      await writes(phone, 'Any news?', 'Mani');
      const chat = await chatOf(phone);
      const note = await crm.call(crm.owner.token, 'post', '/crm/templates', 201, template({ title: 'News', body: 'There is news for you.' }));
      await approve();
      await crm.call(crm.owner.token, 'get', '/crm/templates', 200);
      const send = (status: number) => crm.call(priya.token, 'post', `/crm/inbox/${chat}/template`, status, { templateId: note.id, values: [], key: randomUUID() });
      await send(200);
      // Meta calls it an offer now: it goes only to who agreed to offers.
      kind = 'MARKETING';
      expect(await send(409)).toMatchObject({ code: 'NO_PERMISSION' });
      expect((await crm.call(priya.token, 'get', '/crm/templates', 200)).find((row: Json) => row.id === note.id).category).toBe('MARKETING');
      kind = 'UTILITY';
      await send(200);
      const [lead] = await leadsOf(phone);
      await crm.call(priya.token, 'post', `/crm/leads/${lead.id}/permissions`, 200, { given: false, agreed: [{ channel: 'WHATSAPP', purpose: 'SERVICE' }] });
      expect(await send(409)).toMatchObject({ code: 'STOPPED' });
      kind = undefined;
    });

    it('is written only by who may change the CRM, and removed here and at Meta', async () => {
      if (!E2E_DB_ENABLED) return;
      await crm.call(priya.token, 'post', '/crm/templates', 403, template());
      const one = await crm.call(crm.owner.token, 'post', '/crm/templates', 201, template({ title: 'Old one' }));
      await crm.call(crm.owner.token, 'delete', `/crm/templates/${one.id}`, 200);
      expect((await crm.call(priya.token, 'get', '/crm/templates', 200)).map((row: Json) => row.id)).not.toContain(one.id);
      expect(app.get(MetaGraphClient, { strict: false }).deleteTemplate).toHaveBeenCalled();
    });
  });

  describe('answering', () => {
    let from: string;
    let id: string;
    beforeAll(async () => {
      if (!E2E_DB_ENABLED) return;
      from = somebody();
      await writes(from, 'Price of the cupboard?', 'Asha');
      id = await chatOf(from);
    });
    const lead = async () => (await leadsOf(from))[0];

    it('sends once, however often the same send comes, and the lead moves by what happened', async () => {
      if (!E2E_DB_ENABLED) return;
      const key = randomUUID();
      const before = sent.length;
      const first = await say(priya, id, 'It is 12,000', 200, key);
      expect(await say(priya, id, 'It is 12,000', 200, key)).toMatchObject({ id: first.id, status: 'SENT' });
      expect(sent.slice(before)).toEqual([{ to: from, body: 'It is 12,000', type: 'text' }]);
      expect((await lead()).statusKey).toBe('attempting');
      expect(await read(priya, id)).toMatchObject({ waitingSince: null });
      await writes(from, 'Good, send photos', 'Asha');
      expect((await lead()).statusKey).toBe('contacted');
    });

    it('notes what Meta reports, also before the message id is stored, and never goes back', async () => {
      if (!E2E_DB_ENABLED) return;
      const early = `wamid.early-${randomUUID()}`;
      nextSend = async () => {
        await fromMeta({ statuses: [{ id: early, status: 'delivered' }] });
        return early;
      };
      const message = await say(priya, id, 'Photos follow');
      await app.get(WaCaptureService, { strict: false }).sweep(new Date(Date.now() + 120_000));
      const state = async () => (await read(priya, id)).messages.find((one: Json) => one.id === message.id).status;
      expect(await state()).toBe('DELIVERED');
      await fromMeta({ statuses: [{ id: early, status: 'read' }] });
      await fromMeta({ statuses: [{ id: early, status: 'sent' }] });
      expect(await state()).toBe('READ');
    });

    it('says when it is not known whether a message went, and does not send it again', async () => {
      if (!E2E_DB_ENABLED) return;
      nextSend = async () => { throw new MetaGraphError('Meta did not answer in time', 504); };
      const key = randomUUID();
      expect(await say(priya, id, 'Are you there?', 200, key)).toMatchObject({ status: 'UNKNOWN' });
      const before = sent.length;
      expect(await say(priya, id, 'Are you there?', 200, key)).toMatchObject({ status: 'UNKNOWN' });
      expect(sent).toHaveLength(before);
      nextSend = async () => { throw new MetaGraphError('This number is not on WhatsApp', 400); };
      expect(await say(priya, id, 'Hello?')).toMatchObject({ status: 'FAILED', error: 'This number is not on WhatsApp' });
    });

    it('sends a file, keeps it, and keeps notes to the staff', async () => {
      if (!E2E_DB_ENABLED) return;
      const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
      const res = await crm.send(priya.token, 'post', `/crm/inbox/${id}/files`).field('key', randomUUID()).field('caption', 'This one').attach('file', png, 'cupboard.png');
      expect({ status: res.status, body: res.body }).toMatchObject({ status: 200, body: { data: { kind: 'image', status: 'SENT', file: { name: 'cupboard.png', type: 'image/png' } } } });
      const file = await crm.send(priya.token, 'get', `/crm/inbox/${id}/messages/${res.body.data.id}/file`);
      expect([file.status, file.headers['content-type']]).toEqual([200, 'image/png']);
      const before = sent.length;
      await crm.call(priya.token, 'post', `/crm/inbox/${id}/notes`, 200, { note: 'Wants it before Pongal' });
      expect(sent).toHaveLength(before);
    });

    it('allows no free answer after 24 hours', async () => {
      if (!E2E_DB_ENABLED) return;
      await db(() => crm.prisma.crmConversation.updateMany({ where: { address: `+${from}` }, data: { lastInboundAt: new Date(Date.now() - 25 * 3600_000) } }));
      expect(await read(priya, id)).toMatchObject({ blocked: 'WINDOW_OVER' });
      const before = sent.length;
      expect(await say(priya, id, 'Still interested?', 409)).toMatchObject({ code: 'WINDOW_OVER' });
      expect(sent).toHaveLength(before);
    });

    it('labels, resolves, and opens again when they write', async () => {
      if (!E2E_DB_ENABLED) return;
      await crm.call(priya.token, 'put', `/crm/inbox/${id}/labels`, 200, { labels: ['Furniture', 'Furniture', ' Delivery '] });
      await crm.call(priya.token, 'post', `/crm/inbox/${id}/state`, 200, { state: 'RESOLVED' });
      expect(await read(priya, id)).toMatchObject({ state: 'RESOLVED', labels: ['Furniture', 'Delivery'] });
      await writes(from, 'One more question', 'Asha');
      expect(await read(priya, id)).toMatchObject({ state: 'OPEN', blocked: null });
      expect((await crm.call(priya.token, 'get', '/crm/inbox?view=mine&label=Delivery&q=question', 200)).items.map((one: Json) => one.id)).toEqual([id]);
    });
  });

  describe('who reaches which chat', () => {
    let from: string;
    let id: string;
    beforeAll(async () => {
      if (!E2E_DB_ENABLED) return;
      from = somebody();
      await writes(from, 'Secret order of beds', 'Secret Person');
      id = await chatOf(from);
    });

    const ROUTES: Record<string, { path: (id: string) => string; body?: Json }> = {
      'GET :id': { path: (i) => `/crm/inbox/${i}` },
      'POST :id/messages': { path: (i) => `/crm/inbox/${i}/messages`, body: { text: 'x', key: '00000000-0000-4000-8000-000000000001' } },
      'POST :id/notes': { path: (i) => `/crm/inbox/${i}/notes`, body: { note: 'x' } },
      'POST :id/owner': { path: (i) => `/crm/inbox/${i}/owner`, body: { ownerId: null } },
      'POST :id/ai': { path: (i) => `/crm/inbox/${i}/ai`, body: { on: false } },
      'POST :id/state': { path: (i) => `/crm/inbox/${i}/state`, body: { state: 'PENDING' } },
      'PUT :id/labels': { path: (i) => `/crm/inbox/${i}/labels`, body: { labels: [] } },
      'POST :id/lead': { path: (i) => `/crm/inbox/${i}/lead` },
      'POST :id/template': { path: (i) => `/crm/inbox/${i}/template`, body: { templateId: '00000000-0000-4000-8000-000000000001', values: [], key: '00000000-0000-4000-8000-000000000002' } },
      'GET :id/messages/:messageId/file': { path: (i) => `/crm/inbox/${i}/messages/00000000-0000-4000-8000-000000000001/file` },
    };
    const ELSEWHERE = ['GET /', 'GET summary', 'GET quick-replies', 'POST quick-replies', 'DELETE quick-replies/:id', 'POST :id/files', 'POST :id/handover', 'POST :id/share'];

    it('knows every route of the inbox', () => {
      const verbs = { [RequestMethod.GET]: 'GET', [RequestMethod.POST]: 'POST', [RequestMethod.PUT]: 'PUT', [RequestMethod.DELETE]: 'DELETE' } as Record<number, string>;
      const proto = InboxController.prototype as unknown as Record<string, object>;
      const routes = Object.getOwnPropertyNames(proto).filter((name) => name !== 'constructor' && Reflect.hasMetadata(PATH_METADATA, proto[name])).map((name) => `${verbs[Reflect.getMetadata(METHOD_METADATA, proto[name])]} ${Reflect.getMetadata(PATH_METADATA, proto[name])}`);
      expect(routes.sort()).toEqual([...Object.keys(ROUTES), ...ELSEWHERE].sort());
    });

    it('a colleague, another shop and another company find nothing', async () => {
      if (!E2E_DB_ENABLED) return;
      const other = await crmCompany(app);
      await inboxOn(other);
      for (const { path, body } of Object.values(ROUTES)) {
        const route = Object.keys(ROUTES).find((key) => ROUTES[key].path === path)!;
        const method = route.split(' ')[0].toLowerCase() as 'get';
        for (const who of [arun, meera, other.owner]) await crm.call(who.token, method, path(id), 404, body);
      }
      for (const who of [arun, meera, other.owner]) {
        const list = await crm.call(who.token, 'get', '/crm/inbox?q=Secret', 200);
        expect(list.items).toEqual([]);
      }
      expect((await crm.call(priya.token, 'get', '/crm/inbox?q=Secret', 200)).items).toHaveLength(1);
      // Handing out and sharing are for managers.
      await crm.call(priya.token, 'post', `/crm/inbox/${id}/handover`, 403, { shopId: crm.shopB });
      await crm.call(arun.token, 'post', `/crm/inbox/${id}/share`, 403, { share: true });
    });

    it('after a handover the new shop sees nothing earlier, until a manager shares it', async () => {
      if (!E2E_DB_ENABLED) return;
      const next = (await crm.call(crm.owner.token, 'post', `/crm/inbox/${id}/handover`, 200, { shopId: crm.shopB, note: 'Lives near the second shop' }).then(() => chatOf(from))) as string;
      expect(next).not.toBe(id);
      const theirs = await read(meera, next);
      expect(theirs.messages).toEqual([]);
      expect(theirs.earlier).toEqual({ shared: false, mayShare: false });
      expect(JSON.stringify(theirs)).not.toMatch(/Secret order/);
      expect((await crm.call(meera.token, 'get', '/crm/inbox?q=order%20of%20beds', 200)).items).toEqual([]);
      await read(meera, id, 404);
      // The old shop keeps its part, read only.
      expect(await read(priya, id)).toMatchObject({ handedOver: true, blocked: 'HANDED_OVER' });
      expect(await say(priya, id, 'x', 409)).toMatchObject({ code: 'HANDED_OVER' });
      await writes(from, 'Coming tomorrow', 'Secret Person');
      expect((await read(meera, next)).messages.map((one: Json) => one.body)).toEqual(['Coming tomorrow']);
      await crm.call(crm.owner.token, 'post', `/crm/inbox/${next}/share`, 200, { share: true });
      expect((await read(meera, next)).messages.map((one: Json) => one.body)).toEqual(['Secret order of beds', 'Coming tomorrow']);
    });

    it('is closed while the inbox is switched off', async () => {
      if (!E2E_DB_ENABLED) return;
      const off = await crmCompany(app);
      expect(await off.call(off.owner.token, 'get', '/crm/inbox', 403)).toMatchObject({ code: 'CRM_FEATURE_OFF' });
    });
  });
});
