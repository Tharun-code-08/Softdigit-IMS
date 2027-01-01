import { randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import type { Queue } from 'bullmq';
import request = require('supertest');
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { encryptSecret, getSmtpCredentialsKey } from '../src/common/crypto/secret-cipher';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { TenantBackupService } from '../src/modules/backup/tenant-backup.service';
import { CareSweep } from '../src/modules/crm/care/care-sweep.service';
import { CARE_QUEUE } from '../src/modules/crm/care/care.jobs';
import { TicketDeadlines } from '../src/modules/crm/care/ticket-deadlines.service';
import { ContactPermissionService } from '../src/modules/crm/contact/contact-permission.service';
import { TemplatesService } from '../src/modules/crm/inbox/templates.service';
import { findOrMakeContact, findOrMakePerson } from '../src/modules/crm/people/same-person';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { MetaGraphClient } from '../src/modules/whatsapp-business/meta-graph.client';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

const digits = (length: number) => String(Math.floor(Math.random() * 10 ** length)).padStart(length, '0');
const ON = { ...STARTER_SETUP.features, care: true, inbox: true, serviceDesk: true };
/** At work round the clock, so that an hour of work is an hour. */
const ALWAYS = { days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '23:59', holidays: [] };
const HOUR = 3_600_000;

/** Complaints as tickets, with a deadline and a way back to the chat (#1175). Meta is never called. */
describe('the service desk (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let [priya, arun, there, boss] = [] as unknown as Person[];
  const sent: { to: string; words: string[] }[] = [];
  const saved: Record<string, string | undefined> = {};
  jest.setTimeout(240_000);

  const db = <T>(work: () => Promise<T>, companyId = crm.owner.companyId) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const as = (who: { token: string }, method: 'get' | 'post' | 'patch', path: string, status = 200, body?: Json) => crm.call(who.token, method, `/crm${path}`, status, body);
  const customer = async (customerName: string) => {
    const phone = `9${digits(9)}`;
    return { id: (await crm.call(crm.owner.token, 'post', '/customers', 201, { customerName, shopId: crm.shopA, phone })).id as string, phone, name: customerName };
  };
  /** Somebody who wrote in, in the chat of this salesperson. */
  const chat = (ownerId: string | null, name: string, body = 'My chair broke') => db(() => crm.prisma.$transaction(async (tx) => {
    const companyId = crm.owner.companyId;
    const address = `+919${digits(9)}`;
    const personId = await findOrMakePerson(tx, companyId, [{ kind: 'PHONE', value: address }]);
    const contact = await findOrMakeContact(tx, { companyId, shopId: crm.shopA, personId, ownerId, shared: false }, { name, phone: address });
    const conversation = await tx.crmConversation.create({ data: { companyId, channel: 'WHATSAPP', account: 'n', address, personId, lastInboundAt: new Date() } });
    const period = await tx.crmPeriod.create({ data: { companyId, conversationId: conversation.id, shopId: crm.shopA, ownerId, contactId: contact.id } });
    await tx.crmMessage.create({ data: { companyId, conversationId: conversation.id, periodId: period.id, direction: 'IN', status: 'RECEIVED', body, at: new Date() } });
    return { id: period.id, contactId: contact.id, address };
  }));
  const notices = (ticketId: string, eventType: string) => db(async () => (await crm.prisma.outboxEvent.findMany({ where: { companyId: crm.owner.companyId, eventType, aggregateId: ticketId } })).map((one) => one.payload as Json));
  const tell = () => app.get(TicketDeadlines, { strict: false }).company(crm.owner.companyId);
  const overdue = (id: string) => db(() => crm.prisma.crmComplaint.update({ where: { id }, data: { dueAt: new Date(Date.now() - HOUR) } }));

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    saved.SMTP_CREDENTIALS_KEY = process.env.SMTP_CREDENTIALS_KEY;
    process.env.SMTP_CREDENTIALS_KEY = 'e2e-credentials-key-for-service';
    app = await createE2eApp();
    await app.get<Queue>(getQueueToken(CARE_QUEUE), { strict: false }).pause();
    jest.spyOn(app.get(CareSweep, { strict: false }), 'base').mockReturnValue('https://api.shop.test');
    jest.spyOn(app.get(MetaGraphClient, { strict: false }), 'sendTemplate').mockImplementation(async (_number, _token, to, _name, _language, components) => {
      sent.push({ to, words: ((components[0] as Json | undefined)?.parameters ?? []).map((one: Json) => one.text) });
      return `wamid.s-${randomUUID()}`;
    });
    jest.spyOn(app.get(TemplatesService, { strict: false }), 'asOfNow').mockImplementation(async (row) => row);
    crm = await crmCompany(app);
    await crm.publish({ features: ON, workingHours: ALWAYS });
    [priya, arun, there] = [await crm.person('Priya'), await crm.person('Arun'), await crm.person('There', crm.shopB)];
  });
  afterAll(async () => {
    if (saved.SMTP_CREDENTIALS_KEY === undefined) delete process.env.SMTP_CREDENTIALS_KEY; else process.env.SMTP_CREDENTIALS_KEY = saved.SMTP_CREDENTIALS_KEY;
    if (!app) return;
    await app.get<Queue>(getQueueToken(CARE_QUEUE), { strict: false }).resume();
    await app.close();
  });

  it('gives every ticket its own number, a kind, a priority and a deadline', async () => {
    if (!E2E_DB_ENABLED) return;
    const asha = await customer('Asha');
    const made: Json[] = await Promise.all([1, 2, 3].map((n) => as(priya, 'post', '/complaints', 201, { customerId: asha.id, text: `Broke ${n}`, kind: 'REPAIR', priority: 'URGENT' })));
    expect(new Set(made.map((one) => one.number)).size).toBe(3);
    const [first] = made;
    expect(first).toMatchObject({ kind: 'REPAIR', priority: 'URGENT', late: false, chatId: null, customer: { name: 'Asha' } });
    const hours = (one: Json) => Math.round((Date.parse(one.dueAt) - Date.parse(one.createdAt)) / HOUR);
    expect(hours(first!)).toBe(4);
    // Less urgent after all: it is counted from when it was written down.
    expect(hours(await as(priya, 'patch', `/complaints/${first!.id}`, 200, { priority: 'HIGH' }))).toBe(9);
    await as(priya, 'post', '/complaints', 400, { customerId: asha.id, text: 'x', priority: 'AT ONCE' });
    await as(priya, 'post', '/complaints', 400, { text: 'About nobody' });
    expect(await as(there, 'get', '/complaints')).toEqual([]);
    await as(there, 'patch', `/complaints/${first!.id}`, 404, { priority: 'LOW' });
  });

  it('makes a ticket from a chat of somebody who is no customer, and shows it and the chat only to who may see them', async () => {
    if (!E2E_DB_ENABLED) return;
    const mine = await chat(priya.id, 'Nila Stranger');
    await as(arun, 'post', '/complaints', 404, { chatId: mine.id, text: 'Not my chat' });
    const ticket = await as(priya, 'post', '/complaints', 201, { chatId: mine.id, text: 'Broken leg', kind: 'QUESTION' });
    expect(ticket).toMatchObject({ customer: { name: 'Nila Stranger', phone: mine.address }, chatId: mine.id, kind: 'QUESTION', priority: 'NORMAL' });
    expect((await as(priya, 'get', `/complaints?chatId=${mine.id}`)).map((one: Json) => one.id)).toEqual([ticket.id]);
    expect(await as(arun, 'get', `/complaints?chatId=${mine.id}`)).toEqual([]);
    expect(JSON.stringify(await as(arun, 'get', '/complaints'))).not.toContain('Nila');
    await as(arun, 'patch', `/complaints/${ticket.id}`, 404, { kind: 'OTHER' });

    // Comments follow the ticket.
    const comment = { key: randomUUID(), body: 'I called them' };
    await as(priya, 'post', `/complaints/${ticket.id}/comments`, 201, comment);
    expect(await as(priya, 'get', `/complaints/${ticket.id}/comments`)).toMatchObject([{ body: 'I called them' }]);
    await as(arun, 'get', `/complaints/${ticket.id}/comments`, 404);
    await as(there, 'get', `/complaints/${ticket.id}/comments`, 404);

    // Given to Arun: he sees the ticket and is told, and the chat is still not his.
    await as(priya, 'patch', `/complaints/${ticket.id}`, 200, { ownerId: arun.id, state: 'WORKING' });
    expect((await as(arun, 'get', '/complaints')).find((one: Json) => one.id === ticket.id)).toMatchObject({ chatId: null, owner: { id: arun.id } });
    expect(await notices(ticket.id, 'crm.ticket-given')).toMatchObject([{ userId: arun.id, number: ticket.number, by: 'Priya' }]);

    // Of a customer it is the whole shop's, and the chat is told to nobody else.
    const asha = await customer('Asha Known');
    const known = await chat(priya.id, 'Asha Known');
    await db(() => crm.prisma.crmContact.update({ where: { id: known.contactId }, data: { customerId: asha.id } }));
    const shared = await as(priya, 'post', '/complaints', 201, { chatId: known.id, text: 'A scratch' });
    expect((await as(arun, 'get', '/complaints')).find((one: Json) => one.id === shared.id)).toMatchObject({ customer: { id: asha.id }, chatId: null });
  });

  it('tells the manager about a late one, once, and again after it was opened again', async () => {
    if (!E2E_DB_ENABLED) return;
    const key = rolePermissionsKey(crm.owner.companyId);
    await crm.prisma.systemSetting.create({ data: { key, value: { SALES: ['shop:read', 'crm_lead:read', 'crm_lead:write'], INVENTORY_MANAGER: ['shop:read', 'crm_lead:read', 'crm_lead:write', 'crm_lead:manage'] } } });
    boss = await crm.person('Boss', crm.shopA, 'INVENTORY_MANAGER');
    const bala = await customer('Bala');
    const ticket = await as(priya, 'post', '/complaints', 201, { customerId: bala.id, text: 'Nobody came' });
    await tell();
    expect(await notices(ticket.id, 'crm.ticket-late')).toEqual([]);
    await overdue(ticket.id);
    await Promise.all([tell(), tell()]);
    await tell();
    const told = await notices(ticket.id, 'crm.ticket-late');
    expect(told.filter((one) => one.userId === boss.id)).toMatchObject([{ number: ticket.number, name: 'Bala', text: 'Nobody came' }]);
    expect(told.map((one) => one.userId)).not.toContain(priya.id);
    expect((await as(priya, 'get', '/complaints')).find((one: Json) => one.id === ticket.id)).toMatchObject({ late: true });

    await as(priya, 'patch', `/complaints/${ticket.id}`, 400, { state: 'SOLVED' });
    await as(priya, 'patch', `/complaints/${ticket.id}`, 200, { state: 'SOLVED', solution: 'Went there' });
    const again = await as(priya, 'patch', `/complaints/${ticket.id}`, 200, { state: 'WORKING' });
    expect(again).toMatchObject({ late: false, solvedAt: null });
    expect(Date.parse(again.dueAt)).toBeGreaterThan(Date.now() + 17 * HOUR);
    await overdue(ticket.id);
    await tell();
    expect((await notices(ticket.id, 'crm.ticket-late')).filter((one) => one.userId === boss.id)).toHaveLength(2);
  });

  it('counts them in the ready reports, each over what the person may see', async () => {
    if (!E2E_DB_ENABLED) return;
    const open = async (who: { token: string }) => (await as(who, 'get', '/reports/tickets')).rows.reduce((sum: number, row: Json) => sum + row.values.open, 0);
    const [all, seen] = [await open(crm.owner), (await as(crm.owner, 'get', '/complaints')).filter((one: Json) => one.state !== 'SOLVED').length];
    expect(all).toBe(seen);
    expect(await open(there)).toBe(0);
    const late = (await as(crm.owner, 'get', '/reports/tickets')).rows.find((row: Json) => row.values.late > 0);
    expect((await as(crm.owner, 'get', `/reports/tickets/records?row=${late.key}&column=late`)).items[0]).toMatchObject({ name: 'Bala', text: 'Nobody came' });

    const chitra = await customer('Chitra');
    const ticket = await as(priya, 'post', '/complaints', 201, { customerId: chitra.id, text: 'Late truck', kind: 'DELIVERY' });
    await as(priya, 'patch', `/complaints/${ticket.id}`, 200, { state: 'SOLVED', solution: 'It came' });
    await db(() => crm.prisma.crmComplaint.update({ where: { id: ticket.id }, data: { createdAt: new Date(Date.now() - 6 * HOUR) } }));
    const from = new Date(Date.now() - 2 * 24 * HOUR).toISOString().slice(0, 10);
    const kinds = await as(crm.owner, 'get', `/reports/ticket_kinds?from=${from}`);
    expect(kinds.rows.find((row: Json) => row.key === 'DELIVERY')).toMatchObject({ label: 'Delivery', values: { added: 1, solved: 1, late: 0, hours: 6 } });
    expect(kinds.rows.find((row: Json) => row.key === 'REPAIR').values).toMatchObject({ solved: 0, hours: null });
  });

  it('asks a customer who agreed whether it was solved, and a "no" opens the same ticket again', async () => {
    if (!E2E_DB_ENABLED) return;
    const companyId = crm.owner.companyId;
    const number = `11${digits(13)}`;
    const [yes, silent] = [await customer('Devi'), await customer('Elango')];
    const question = await db(async () => {
      await crm.prisma.channelAccount.create({ data: { companyId, channel: 'WHATSAPP', provider: 'meta', businessAccountId: `waba-${number}`, phoneNumberId: number, displayPhone: '+91 90000 00000', verifiedName: 'E2E', accessToken: encryptSecret('own-token', getSmtpCredentialsKey()), status: 'ACTIVE' } });
      const personId = await crm.prisma.$transaction((tx) => findOrMakePerson(tx, companyId, [{ kind: 'PHONE', value: `+91${yes.phone}` }]));
      await app.get(ContactPermissionService, { strict: false }).record(crm.prisma, { companyId, shopId: crm.shopA, personId, actorId: null }, [{ channel: 'WHATSAPP', purpose: 'SERVICE' }], { given: true, basis: 'PERMISSION', text: 'Test', source: 'Test' });
      return crm.prisma.crmWaTemplate.create({ data: { companyId, wabaId: `waba-${number}`, title: 'Solved?', name: `t_${digits(8)}`, language: 'en', category: 'UTILITY', body: 'Hello {{1}}, is {{2}} solved? {{3}} Thank you.', variables: ['name', 'product', 'link'], status: 'APPROVED' } });
    });
    await crm.call(crm.owner.token, 'post', '/crm/care/rules', 201, { name: 'Solved?', shopId: crm.shopA, kind: 'SOLVED', days: 0, active: true, templateId: question.id });
    const round = () => app.get(CareSweep, { strict: false }).company(companyId);
    const tickets: Json[] = [];
    for (const one of [yes, silent]) {
      const ticket = await as(priya, 'post', '/complaints', 201, { customerId: one.id, text: 'The drawer sticks' });
      tickets.push(await as(priya, 'patch', `/complaints/${ticket.id}`, 200, { state: 'SOLVED', solution: 'Oiled it', ownerId: priya.id }));
    }
    await round();
    await round();
    expect(sent.map((one) => one.to)).toEqual([`91${yes.phone}`]);
    expect(sent[0]!.words[1]).toBe(`ticket ${tickets[0]!.number}`);

    const page = `/api/v1/public/crm/feedback/${sent[0]!.words[2]!.split('/').at(-1)}`;
    expect((await request(app.getHttpServer()).get(page)).text).toContain('was it solved?');
    expect((await request(app.getHttpServer()).post(page).type('form').send({ rating: '1', words: 'It sticks again' })).text).toContain('Thank you');
    const back = (await as(priya, 'get', '/complaints')).find((one: Json) => one.id === tickets[0]!.id);
    expect(back).toMatchObject({ state: 'WORKING', customerNote: 'It sticks again', late: false });
    expect(await notices(back.id, 'crm.ticket-given')).toEqual(expect.arrayContaining([expect.objectContaining({ userId: priya.id, again: true })]));
    // No second ticket, and no bad mark for the shop.
    expect((await as(priya, 'get', '/complaints')).filter((one: Json) => one.customer.id === yes.id)).toHaveLength(1);
    expect(await as(priya, 'get', '/care/feedback')).toMatchObject({ asked: 0, answered: 0 });
    await round();
    expect(sent).toHaveLength(1);
  });

  it('goes with the person whose data is deleted, and comes back from a backup', async () => {
    if (!E2E_DB_ENABLED) return;
    const gone = await chat(null, 'Zebulon Gone');
    const ticket = await as(crm.owner, 'post', '/complaints', 201, { chatId: gone.id, text: 'Zebulon is angry' });
    await as(crm.owner, 'post', `/complaints/${ticket.id}/comments`, 201, { key: randomUUID(), body: 'Zebulon called' });
    const backups = app.get(TenantBackupService, { strict: false });
    const file = backups.parseBackupBuffer(backups.serializeBackup(await db(() => backups.exportCompany(crm.owner.companyId))));
    expect((file.crmComplaints as Json[]).find((one) => one.id === ticket.id)).toMatchObject({ number: ticket.number, contactId: gone.contactId, periodId: gone.id });

    expect((await as(crm.owner, 'post', `/people/${gone.contactId}/erase`, 200, { askedBy: 'PERSON', confirmed: true })).removed).toMatchObject({ afterSale: 1, comments: 1 });
    expect(JSON.stringify(await as(crm.owner, 'get', '/complaints'))).not.toContain('Zebulon');
    expect(await db(() => crm.prisma.recordComment.count({ where: { recordType: 'TICKET', recordId: ticket.id } }))).toBe(0);

    const tag = randomUUID().slice(0, 8);
    const target = (await TenantContext.runWithSystemAccess(async () => await crm.prisma.company.create({ data: { companyCode: `RST-${tag}`, companyName: `Restored ${tag}`, isActive: false, subscriptionPlan: 'PLUS', subscriptionStatus: 'ACTIVE', billingCycle: 'YEARLY' } }))).id;
    await db(() => backups.applyTenantReplace(target, { ...file, shops: file.shops.map((shop, i) => ({ ...shop, shopNumber: `RST-${i}-${tag}` })) }, crm.owner.user.id), target);
    const copies = await db(() => crm.prisma.crmComplaint.findMany({ where: { companyId: target }, include: { contact: true, period: true } }), target);
    expect(copies.length).toBeGreaterThan(5);
    expect(copies.map((one) => one.text)).not.toContain('Zebulon is angry');
    const nila = copies.find((one) => one.text === 'Broken leg')!;
    expect(nila).toMatchObject({ kind: 'QUESTION', contact: { name: 'Nila Stranger', companyId: target }, period: { companyId: target } });
    // What was late is not told again in the copy.
    expect(copies.every((one) => one.dueAt === null || one.raisedAt !== null)).toBe(true);
  });

  it('is as it always was while the desk is off', async () => {
    if (!E2E_DB_ENABLED) return;
    await crm.publish({ features: { ...ON, serviceDesk: false } });
    const farida = await customer('Farida');
    const plain = await as(priya, 'post', '/complaints', 201, { customerId: farida.id, text: 'Too slow' });
    expect(plain).toMatchObject({ dueAt: null, late: false, kind: 'COMPLAINT' });
    for (const body of [{ customerId: farida.id, text: 'x', priority: 'HIGH' }, { chatId: randomUUID(), text: 'x' }]) expect(await as(priya, 'post', '/complaints', 403, body)).toMatchObject({ code: 'CRM_FEATURE_OFF' });
    await as(priya, 'get', `/complaints/${plain.id}/comments`, 403);
    await as(crm.owner, 'get', '/reports/tickets', 403);
    expect((await as(crm.owner, 'get', '/reports')).map((one: Json) => one.key)).not.toContain('tickets');
    await crm.publish({ features: ON });
  });
});
