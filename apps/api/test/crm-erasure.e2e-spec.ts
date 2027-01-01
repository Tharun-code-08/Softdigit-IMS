import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { MailService } from '../src/common/mail/mail.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { TenantBackupService } from '../src/modules/backup/tenant-backup.service';
import { BinService } from '../src/modules/crm/bin/bin.service';
import { ContactPermissionService } from '../src/modules/crm/contact/contact-permission.service';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { settleRelay } from './helpers/relay';

const features = { ...STARTER_SETUP.features, deals: true, care: true, inbox: true, email: true, comments: true, meetings: true, visits: true, loyalty: true };

/** A person's data deleted on request, old leads cleaned up, and both in a backup (#1171). */
describe('data care (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let backups: TenantBackupService;
  jest.setTimeout(240_000);
  const db = <T>(work: () => Promise<T>, companyId = crm.owner.companyId) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const call = (as: string, method: 'get' | 'post' | 'patch' | 'delete', path: string, status: number, body?: Json) => crm.call(as, method, `/crm${path}`, status, body);
  const boss = (method: 'get' | 'post' | 'patch' | 'delete', path: string, status: number, body?: Json) => call(crm.owner.token, method, path, status, body);
  const erase = (contactId: string) => boss('post', `/people/${contactId}/erase`, 200, { askedBy: 'PERSON', confirmed: true });

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    jest.spyOn(app.get(MailService, { strict: false }), 'sendTenantMail').mockImplementation(async (_company, args) => ({ messageId: `<${randomUUID()}@out.test>`, providerMessageId: randomUUID(), to: args.to, from: 'shop@mail.test', accepted: [args.to], rejected: [] } as never));
    crm = await crmCompany(app);
    await crm.publish({ features });
    priya = await crm.person('Priya');
    backups = app.get(TenantBackupService, { strict: false });
  });
  afterAll(async () => { if (app) await app.close(); });

  /** Every text of every CRM table, of Mail, comments, notices and approvals of this company. */
  async function everythingSaid(): Promise<string> {
    const tables = (await TenantContext.runWithSystemAccess(() => crm.prisma.$queryRaw<{ table_name: string }[]>`SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'company_id' AND (table_name LIKE 'crm\\_%' OR table_name IN ('mail_messages', 'mail_threads', 'record_comments', 'notifications', 'approval_requests', 'outbox_events'))`)).map((one) => one.table_name);
    expect(tables.length).toBeGreaterThan(40);
    const parts = await TenantContext.runWithSystemAccess(async () => {
      const all: string[] = [];
      for (const table of tables) all.push(...(await crm.prisma.$queryRawUnsafe<{ said: string }[]>(`SELECT row_to_json(t)::text AS said FROM "${table}" t WHERE company_id = '${crm.owner.companyId}'`)).map((one) => `${table}: ${one.said}`));
      return all;
    });
    return parts.join('\n');
  }

  it('removes a person from every table, keeps the figures and the customer, and writes down the request', async () => {
    if (!E2E_DB_ENABLED) return;
    const tag = `Zebulon${randomUUID().slice(0, 6)}`;
    const [phone, email] = [`96${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`, `${tag.toLowerCase()}@example.com`];
    const lead = await crm.lead(priya.token, { name: tag, phone, email, organisation: `${tag} Traders`, need: `For ${tag}`, followUpAt: '2027-06-01T10:00:00Z' });
    const won = await call(priya.token, 'post', `/leads/${lead.id}/deals`, 201, { title: `${tag} chairs`, value: 5000 });
    await call(priya.token, 'post', `/leads/${lead.id}/convert`, 200, {});
    const { customerId } = await call(priya.token, 'get', `/leads/${lead.id}`, 200);
    await call(priya.token, 'post', `/deals/${won.id}/stage`, 200, { stageKey: 'won' });
    const open = await call(priya.token, 'post', `/leads/${lead.id}/deals`, 201, { title: `${tag} tables` });
    for (const path of [`/leads/${lead.id}`, `/deals/${won.id}`, `/deals/${open.id}`]) await call(priya.token, 'post', `${path}/comments`, 201, { key: randomUUID(), body: `${tag} called` });
    await call(priya.token, 'post', '/tasks', 201, { title: `Ring ${tag}`, contactId: lead.contactId, dueAt: '2027-06-01T10:00:00Z' });
    await boss('post', '/tasks', 201, { title: `Ask ${tag}`, leadId: lead.id, assigneeId: priya.id, dueAt: '2027-06-01T10:00:00Z' });
    await call(priya.token, 'post', '/emails', 200, { leadId: lead.id, subject: `Hello ${tag}`, text: 'x', key: randomUUID() });
    await boss('post', '/complaints', 201, { customerId, text: `${tag} is angry` });
    // A meeting, a visit, and what staff typed beside their points.
    await boss('post', '/meetings', 201, { title: `Meet ${tag}`, leadId: lead.id, hostId: priya.id, contactIds: [lead.contactId], invite: true, startsAt: new Date(Date.now() + 86_400_000).toISOString(), minutes: 30 });
    await call(priya.token, 'post', '/visits', 201, { contactId: lead.contactId, onDay: new Date().toISOString().slice(0, 10), purpose: `See ${tag}` });
    await boss('post', `/loyalty/customers/${customerId}/correct`, 200, { points: 5, note: `For ${tag}`, key: randomUUID() });
    // What they typed into a form, and what somebody with a longer address typed.
    const entry = await db(async () => {
      const companyId = crm.owner.companyId;
      const form = await crm.prisma.crmForm.create({ data: { companyId, shopId: crm.shopA, name: 'Website', publicKey: randomUUID(), waCode: 'FEDCBA', sourceKey: 'website' } });
      const [, longer] = await Promise.all([{ email, text: 'theirs' }, { email: `raj${email.replace(tag.toLowerCase(), 'kumar')}`, text: `not ${email.length} letters` }].map((data) => crm.prisma.crmSubmission.create({ data: { companyId, formId: form.id, shopId: crm.shopA, via: 'FORM', externalId: randomUUID(), data, state: 'DONE' } })));
      return longer!.id;
    });
    // A second enquiry of the same person, in another shop, and a say in somebody else's deal.
    await crm.lead(crm.owner.token, { name: `${tag} again`, phone, shopId: crm.shopB });
    const other = await crm.lead(crm.owner.token, { name: 'Somebody Else' });
    const others = await boss('post', `/leads/${other.id}/deals`, 201, { title: 'Not theirs' });
    await crm.call(crm.owner.token, 'put', `/crm/deals/${others.id}/contacts/${lead.contactId}`, 200, { role: 'PAYS' });
    expect(await everythingSaid()).toContain(tag);
    expect(entry).toEqual(expect.any(String));

    await call(priya.token, 'get', `/people/${lead.contactId}/erase`, 403);
    await call(priya.token, 'post', `/people/${lead.contactId}/erase`, 403, { askedBy: 'PERSON', confirmed: true });
    await boss('post', `/people/${lead.contactId}/erase`, 400, { askedBy: 'PERSON', confirmed: false });
    const asked = await boss('get', `/people/${lead.contactId}/erase`, 200);
    expect(asked).toMatchObject({ staysCustomer: true, removed: { leads: 2, openDeals: 1, closedDeals: 1, chats: 1, messages: 1, emails: 2, comments: 3, tasks: 2, meetings: 1, visits: 1, forms: 1, afterSale: 1 } });
    expect((await erase(lead.contactId)).removed).toEqual(asked.removed);

    // Nothing that was on its way arrives afterwards.
    await settleRelay(app, crm.owner.companyId);
    const left = await everythingSaid();
    for (const word of [tag, email, phone]) expect(left.split('\n').filter((one) => one.toLowerCase().includes(word.toLowerCase()))).toEqual([]);
    expect(await db(() => crm.prisma.crmSubmission.count({ where: { id: entry } }))).toBe(1);
    await boss('get', `/people/${lead.contactId}`, 404);
    await boss('get', `/leads/${lead.id}`, 404);
    // The figure of the sale stays, without a name.
    expect(await boss('get', `/deals/${won.id}`, 200)).toMatchObject({ title: 'Deleted person', value: '5000', stageKind: 'WON', leadId: null, contact: { name: 'Deleted person', phone: null } });
    expect((await boss('get', `/deals/${others.id}`, 200)).title).toBe('Not theirs');
    expect(await db(() => crm.prisma.customer.findUniqueOrThrow({ where: { id: customerId } }))).toMatchObject({ customerName: expect.stringContaining(tag) });
    // The points stand for invoices, which stay too.
    expect((await boss('get', `/loyalty/customers/${customerId}`, 200)).entries).toMatchObject([{ kind: 'CORRECTION', points: 5, note: null }]);
    const [request] = await boss('get', '/erasures', 200);
    expect(request).toMatchObject({ askedBy: 'PERSON', removed: asked.removed });
    expect(JSON.stringify(request)).not.toContain(tag);
    await call(priya.token, 'get', '/erasures', 403);
  });

  it('nobody writes to them first again, no list brings them back, and they can come back by themselves', async () => {
    if (!E2E_DB_ENABLED) return;
    const phone = `95${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const lead = await crm.lead(priya.token, { name: 'Forget Me', phone });
    await call(priya.token, 'post', `/leads/${lead.id}/permissions`, 200, { given: true, agreed: [{ channel: 'WHATSAPP', purpose: 'PROMOTION' }] });
    await erase(lead.contactId);

    const rows = `Name,Phone\nForget Me,${phone}\nFresh One,9${phone.slice(1).split('').reverse().join('')}`;
    const fields = { columns: JSON.stringify(['name', 'phone']), shopId: crm.shopA };
    let upload = crm.send(crm.owner.token, 'post', '/crm/imports/check').attach('file', Buffer.from(rows), 'a.csv');
    for (const [key, value] of Object.entries(fields)) upload = upload.field(key, value);
    expect((await upload.expect(200)).body.data.problems).toMatchObject([{ row: 2, problem: 'This person asked for their data to be deleted' }]);

    // They come to the shop again: a new person, who is answered and gets no offers.
    const again = await crm.lead(priya.token, { name: 'Back Again', phone });
    const states = async () => Object.fromEntries((await call(priya.token, 'get', `/leads/${again.id}`, 200)).permissions.map((one: Json) => [`${one.channel} ${one.purpose}`, one.state]));
    expect(await states()).toMatchObject({ 'WHATSAPP ENQUIRY': 'YES', 'WHATSAPP PROMOTION': 'NO' });
    const permissions = app.get(ContactPermissionService, { strict: false });
    expect(await db(() => permissions.offersTo(crm.owner.companyId, crm.shopA, [`+91${phone}`]))).toEqual(new Map([[`+91${phone}`, 'STOPPED']]));
    // Only their own new yes changes that.
    await call(priya.token, 'post', `/leads/${again.id}/permissions`, 200, { given: true, agreed: [{ channel: 'WHATSAPP', purpose: 'PROMOTION' }] });
    expect(await states()).toMatchObject({ 'WHATSAPP PROMOTION': 'YES' });
    // Another company knows nothing of it.
    const elsewhere = await crmCompany(app);
    const theirs = await elsewhere.lead(elsewhere.owner.token, { phone });
    expect(theirs.permissions.find((one: Json) => one.purpose === 'PROMOTION')).toMatchObject({ state: 'UNKNOWN' });
  });

  it('a backup holds the rest of the CRM, and a person deleted after it was made does not come back with it', async () => {
    if (!E2E_DB_ENABLED) return;
    const company = await crmCompany(app);
    await company.publish({ features });
    const at = <T>(work: () => Promise<T>) => db(work, company.owner.companyId);
    const owner = company.owner.token;
    const keep = await company.lead(owner, { name: 'Stays', email: 'stays@example.com' });
    const gone = await company.lead(owner, { name: 'Goes Away', phone: '9811000011', email: 'goes@example.com' });
    for (const one of [keep, gone]) await company.call(owner, 'post', '/crm/emails', 200, { leadId: one.id, subject: `To ${one.name}`, text: 'x', key: randomUUID() });
    const deal = await company.call(owner, 'post', `/crm/leads/${keep.id}/deals`, 201, { title: 'Ten beds' });
    await company.call(owner, 'put', `/crm/deals/${deal.id}/contacts/${keep.contactId}`, 200, { role: 'DECIDES' });
    await company.call(owner, 'post', '/crm/tasks', 201, { title: 'On the deal', dealId: deal.id, dueAt: '2027-06-01T10:00:00Z', repeat: 'MONTHLY' });
    await company.call(owner, 'post', '/crm/email-templates', 201, { name: 'Price', subject: 'About {{need}}', body: 'Dear {{name}}' });
    const { customerId } = await company.call(owner, 'post', `/crm/leads/${keep.id}/convert`, 200, {});
    await company.call(owner, 'post', '/crm/complaints', 201, { customerId, text: 'A leg is loose' });
    await at(async () => {
      const companyId = company.owner.companyId;
      const form = await company.prisma.crmForm.create({ data: { companyId, shopId: company.shopA, name: 'Website', publicKey: randomUUID(), waCode: 'ABCDEF', sourceKey: 'website', active: true, hookHash: 'hash-of-a-secret', versions: { create: { companyId, version: 1, content: { title: 'Ask us' } } } } });
      for (const phone of ['+91 98110 00011', '9811000099']) await company.prisma.crmSubmission.create({ data: { companyId, formId: form.id, shopId: company.shopA, via: 'FORM', externalId: randomUUID(), data: { phone, token_amount: '500' }, state: 'DONE' } });
      const segment = await company.prisma.crmSegment.create({ data: { companyId, shopId: company.shopA, name: 'Chennai', definition: { all: [{ kind: 'city', anyOf: ['Chennai'] }] } } });
      await company.prisma.crmCampaign.create({ data: { companyId, shopId: company.shopA, name: 'Pongal', segmentId: segment.id, state: 'RUNNING', people: 2, recipients: { create: ['+919811000011', '+919811000099'].map((address) => ({ companyId, shopId: company.shopA, name: 'x', address, state: 'QUEUED' })) } } });
    });

    const file = backups.serializeBackup(await at(() => backups.exportCompany(company.owner.companyId)));
    const payload = backups.parseBackupBuffer(file);
    expect(JSON.stringify(payload)).not.toContain('hash-of-a-secret');
    expect(payload).toMatchObject({ crmMessages: [{}, {}], crmTasks: [{ title: 'On the deal' }], crmDealContacts: [{ role: 'DECIDES' }], crmEmailTemplates: [{ name: 'Price' }], crmComplaints: [{ text: 'A leg is loose' }], crmForms: [{ name: 'Website' }], crmSubmissions: [{}, {}], crmCampaignRecipients: [{}, {}] });
    await company.call(owner, 'post', `/crm/people/${gone.contactId}/erase`, 200, { askedBy: 'PERSON', confirmed: true });

    const tag = randomUUID().slice(0, 8);
    const target = (await TenantContext.runWithSystemAccess(async () => await company.prisma.company.create({ data: { companyCode: `RST-${tag}`, companyName: `Restored ${tag}`, isActive: false, subscriptionPlan: 'PLUS', subscriptionStatus: 'ACTIVE', billingCycle: 'YEARLY' } }))).id;
    await db(() => backups.applyTenantReplace(target, { ...payload, shops: payload.shops.map((shop, i) => ({ ...shop, shopNumber: `RST-${i}-${tag}` })) }, company.owner.user.id), target);
    const read = <T>(work: () => Promise<T>) => db(work, target);
    const of = { where: { companyId: target } };
    expect((await read(() => company.prisma.crmContact.findMany(of))).map((one) => one.name)).toEqual(['Stays']);
    expect((await read(() => company.prisma.crmMessage.findMany({ ...of, include: { period: { include: { lead: { include: { contact: true } } } } } }))).map((one) => [one.body.split('\n')[0], one.period.lead?.contact.name])).toEqual([['To Stays', 'Stays']]);
    expect(await read(() => company.prisma.crmTask.findMany({ ...of, include: { deal: true } }))).toMatchObject([{ title: 'On the deal', repeat: 'MONTHLY', repeatDay: 1, deal: { title: 'Ten beds', companyId: target } }]);
    expect(await read(() => company.prisma.crmDealContact.findMany({ ...of, include: { contact: true } }))).toMatchObject([{ role: 'DECIDES', contact: { name: 'Stays' } }]);
    expect(await read(() => company.prisma.crmComplaint.findMany({ ...of, include: { customer: true } }))).toMatchObject([{ text: 'A leg is loose', customer: { customerName: 'Stays' } }]);
    expect(await read(() => company.prisma.crmEmailTemplate.findMany(of))).toMatchObject([{ body: 'Dear {{name}}' }]);
    // A form comes back closed, under a new address; nothing is sent from the copy.
    expect(await read(() => company.prisma.crmForm.findMany({ ...of, include: { versions: true } }))).toMatchObject([{ active: false, hookHash: null, versions: [{ content: { title: 'Ask us' } }] }]);
    expect((await read(() => company.prisma.crmSubmission.findMany(of))).map((one) => one.data)).toEqual([{ phone: '9811000099', token_amount: '500' }]);
    expect(await read(() => company.prisma.crmCampaign.findMany({ ...of, include: { recipients: true, segment: true } }))).toMatchObject([{ state: 'STOPPED', segment: { name: 'Chennai' }, recipients: [{ address: '+919811000099', state: 'SKIPPED' }] }]);
    // They come to the shop again. A file made after that holds them, and brings them back.
    await company.lead(owner, { name: 'Here Again', phone: '9811000011' });
    const later = backups.parseBackupBuffer(backups.serializeBackup(await at(() => backups.exportCompany(company.owner.companyId))));
    const second = (await TenantContext.runWithSystemAccess(async () => await company.prisma.company.create({ data: { companyCode: `RST2-${tag}`, companyName: `Restored twice ${tag}`, isActive: false, subscriptionPlan: 'PLUS', subscriptionStatus: 'ACTIVE', billingCycle: 'YEARLY' } }))).id;
    await db(() => backups.applyTenantReplace(second, { ...later, shops: later.shops.map((shop, i) => ({ ...shop, shopNumber: `RST2-${i}-${tag}` })) }, company.owner.user.id), second);
    expect((await db(() => company.prisma.crmContact.findMany({ where: { companyId: second } }), second)).map((one) => one.name).sort()).toEqual(['Here Again', 'Stays']);
    // And the copy knows whom not to write to.
    expect(await read(() => company.prisma.crmErasure.count(of))).toBe(1);
    expect(await read(() => app.get(ContactPermissionService, { strict: false }).offersTo(target, company.shopA, ['+919811000011']))).toEqual(new Map());
  });

  it('old closed leads go to the Bin only when the owner chose it, and only those nobody needs', async () => {
    if (!E2E_DB_ENABLED) return;
    const company = await crmCompany(app);
    await company.publish({ features });
    const owner = company.owner.token;
    const closed = async (name: string) => { const lead = await company.lead(owner, { name }); await company.call(owner, 'post', `/crm/leads/${lead.id}/status`, 200, { statusKey: 'lost', reason: 'Too dear' }); return lead; };
    const [old, recent, busy] = [await closed('Old One'), await closed('Recent One'), await closed('Busy One')];
    await company.call(owner, 'post', '/crm/tasks', 201, { title: 'Still to do', leadId: busy.id, dueAt: '2027-06-01T10:00:00Z' });
    await db(() => company.prisma.crmLead.updateMany({ where: { id: { in: [old.id, busy.id] } }, data: { statusAt: new Date(Date.now() - 400 * 86_400_000) } }), company.owner.companyId);
    const names = async () => (await company.call(owner, 'get', '/crm/bin', 200)).items.map((one: Json) => one.name);
    await app.get(BinService).cleanUp();
    expect(await names()).toEqual([]);

    const { version } = await company.call(owner, 'get', '/crm/setup', 200);
    await company.call(owner, 'patch', '/crm/setup', 400, { version, changes: { cleanup: { closedLeadMonths: 3 } } });
    await company.call(owner, 'patch', '/crm/setup', 200, { version, changes: { cleanup: { closedLeadMonths: 12 } } });
    await app.get(BinService).cleanUp();
    expect(await names()).toEqual(['Old One']);
    await company.call(owner, 'get', `/crm/leads/${recent.id}`, 200);
    await company.call(owner, 'post', `/crm/leads/${old.id}/restore`, 200);
    expect((await company.call(owner, 'get', `/crm/leads/${old.id}`, 200)).timeline.find((one: Json) => one.type === 'DELETED')).toMatchObject({ rule: 'Closed more than 12 months ago', by: null });
    // Taken back, it stays: the next round does not put it there again.
    await app.get(BinService).cleanUp();
    expect(await names()).toEqual([]);
  });
});
