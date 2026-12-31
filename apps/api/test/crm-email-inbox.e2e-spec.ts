import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { MailService } from '../src/common/mail/mail.service';
import { StorageService } from '../src/common/storage/storage.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { WorkspaceMailService } from '../src/modules/email-senders/workspace-mail.service';
import { EmailCaptureService } from '../src/modules/crm/inbox/email-capture.service';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

/** Mail to the company's address in the team inbox (#1092). Nothing is really sent. */
describe('email in the CRM inbox (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let send: jest.SpyInstance;
  jest.setTimeout(240_000);

  const inCompany = <T>(company: CrmCompany, work: () => Promise<T>) => TenantContext.run({ companyId: company.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const db = <T>(work: () => Promise<T>) => inCompany(crm, work);
  // A mail is taken once its files are in too, a little after it arrived.
  const sweep = (later = 3 * 60_000) => app.get(EmailCaptureService, { strict: false }).sweep(new Date(Date.now() + later));
  const switchOn = (company: CrmCompany) => company.publish({ features: { ...STARTER_SETUP.features, inbox: true, email: true } });

  /** A mail as the receiving part keeps it. */
  async function mail(from: string, subject: string, text: string, more: Json = {}, company = crm) {
    const companyId = company.owner.companyId;
    return inCompany(company, async () => {
      const thread = await company.prisma.mailThread.create({ data: { companyId, subject, subjectKey: subject.toLowerCase(), counterpartyEmail: from, lastMessageAt: new Date() } });
      return company.prisma.mailMessage.create({ data: { companyId, threadId: thread.id, direction: 'INBOUND', fromEmail: from, fromName: 'Kavya', toEmails: ['shop@mail.test'], subject, textBody: text, messageIdHeader: `<${randomUUID()}@mail.test>`, receivedAt: new Date(), ...more } });
    });
  }
  const chats = async (q: string, who: { token: string } = crm.owner) => (await crm.call(who.token, 'get', `/crm/inbox?q=${encodeURIComponent(q)}`, 200)).items as Json[];

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    send = jest.spyOn(app.get(MailService, { strict: false }), 'sendTenantMail').mockImplementation(async (_company, args) => ({ messageId: `<${randomUUID()}@out.test>`, providerMessageId: randomUUID(), to: args.to, from: 'shop@mail.test', accepted: [args.to], rejected: [] } as never));
    crm = await crmCompany(app);
    priya = await crm.person('Priya');
    jest.spyOn(app.get(WorkspaceMailService, { strict: false }), 'receivingAddress').mockResolvedValue('acme@mail.test');
    await switchOn(crm);
  });
  afterAll(async () => { if (app) await app.close(); });

  it('brings new mail into the company list, without making a lead, once', async () => {
    if (!E2E_DB_ENABLED) return;
    const from = `kavya-${randomUUID().slice(0, 6)}@example.com`;
    await mail(from, 'Table enquiry', 'Do you have a round table?');
    await sweep(1000);
    expect(await chats('round table')).toEqual([]);
    await sweep();
    await sweep();
    const [chat] = await chats('round table');
    expect(chat).toMatchObject({ channel: 'EMAIL', phone: from, shop: null, owner: null, lead: null });
    const open = await crm.call(crm.owner.token, 'get', `/crm/inbox/${chat.id}`, 200);
    expect(open.messages.map((one: Json) => [one.kind, one.body])).toEqual([['email', 'Table enquiry\n\nDo you have a round table?']]);
    expect(open).toMatchObject({ blocked: null, windowEndsAt: null });
    // A salesperson does not see it until it has a shop: company mail holds more than enquiries.
    expect(await chats('round table', priya)).toEqual([]);
  });

  it('leaves out programs, automatic answers, staff, older mail, and companies that did not switch it on', async () => {
    if (!E2E_DB_ENABLED) return;
    await mail('no-reply@bank.example', 'Statement', 'Attached');
    await mail('someone@example.com', 'Out of office', 'Away', { autoSubmitted: true });
    const staff = await db(() => crm.prisma.user.findUniqueOrThrow({ where: { id: priya.id }, select: { email: true } }));
    await mail(staff.email, 'From staff', 'test');
    await mail('old@example.com', 'Old mail', 'from before', { receivedAt: new Date(Date.now() - 3600_000) });
    const quiet = await crmCompany(app);
    await mail('kavya@example.com', 'Hello', 'there', {}, quiet);
    await sweep();
    for (const words of ['Statement', 'Out of office', 'From staff', 'Old mail']) expect(await chats(words)).toEqual([]);
    expect(await inCompany(quiet, () => quiet.prisma.crmConversation.count({ where: { companyId: quiet.owner.companyId } }))).toBe(0);
  });

  it('is answered in its own thread, with no 24 hours, and becomes a lead when somebody says so', async () => {
    if (!E2E_DB_ENABLED) return;
    const from = `dev-${randomUUID().slice(0, 6)}@example.com`;
    const received = await mail(from, 'Bulk chairs', 'We need 40 chairs.');
    await sweep();
    const [chat] = await chats('40 chairs');
    await crm.call(crm.owner.token, 'post', `/crm/inbox/${chat.id}/handover`, 200, { shopId: crm.shopA });
    await db(() => crm.prisma.crmConversation.updateMany({ where: { address: from }, data: { lastInboundAt: new Date(Date.now() - 72 * 3600_000) } }));
    const sent = await crm.call(priya.token, 'post', `/crm/inbox/${chat.id}/messages`, 200, { text: 'Yes, we can.', key: randomUUID() });
    expect(sent).toMatchObject({ kind: 'email', status: 'SENT' });
    expect(send.mock.calls.at(-1)![1]).toMatchObject({ to: from, replyTo: 'acme@mail.test', subject: 'Re: Bulk chairs', headers: { 'In-Reply-To': received.messageIdHeader, References: received.messageIdHeader } });
    const thread = await db(() => crm.prisma.mailMessage.findMany({ where: { threadId: received.threadId }, orderBy: { createdAt: 'asc' }, select: { direction: true, messageIdHeader: true, fromEmail: true } }));
    expect(thread[1].fromEmail).toBe('shop@mail.test');
    expect(thread.map((one) => one.direction)).toEqual(['INBOUND', 'OUTBOUND']);
    expect(thread[1].messageIdHeader).toContain('@out.test');
    await crm.call(priya.token, 'post', `/crm/inbox/${chat.id}/lead`, 200);
    const lead = await db(() => crm.prisma.crmLead.findFirstOrThrow({ where: { periods: { some: { id: chat.id } } } }));
    expect(lead).toMatchObject({ sourceKey: 'email', shopId: crm.shopA, need: expect.stringContaining('40 chairs') });
    // A stop for mail closes mail.
    await crm.call(priya.token, 'post', `/crm/leads/${lead.id}/permissions`, 200, { given: false, agreed: [{ channel: 'EMAIL', purpose: 'ENQUIRY' }] });
    await crm.call(priya.token, 'post', `/crm/inbox/${chat.id}/messages`, 409, { text: 'Hello?', key: randomUUID() });

    // A further mail on a judged lead's thread: the AI is to look at that lead again.
    await crm.publish({ features: { ...STARTER_SETUP.features, inbox: true, email: true, aiScore: true } });
    await db(() => crm.prisma.crmLead.update({ where: { id: lead.id }, data: { aiDueAt: new Date(Date.now() + 86_400_000) } }));
    await mail(from, 'Re: Bulk chairs', 'We need them next week.');
    await sweep();
    expect((await db(() => crm.prisma.crmLead.findUniqueOrThrow({ where: { id: lead.id } }))).aiDueAt!.getTime()).toBeLessThan(Date.now() + 3 * 60_000);
    await switchOn(crm);
  });

  it('answers only the mail of this address, and says so when the mail server refused', async () => {
    if (!E2E_DB_ENABLED) return;
    const tail = `${randomUUID().slice(0, 6)}@example.com`;
    const hers = await mail(`ravi_k-${tail}`, 'Sofa price', 'How much is the sofa?');
    // Newer, from an address that only looks alike to a careless search.
    await mail(`ravi.k-${tail}`, 'Private matter', 'Another person entirely');
    await sweep();
    const [chat] = await chats('How much is the sofa');
    await crm.call(crm.owner.token, 'post', `/crm/inbox/${chat.id}/handover`, 200, { shopId: crm.shopA });
    send.mockRejectedValueOnce(Object.assign(new Error('Mail server rejected recipient(s): x'), { responseCode: 550 }));
    const failed = await crm.call(priya.token, 'post', `/crm/inbox/${chat.id}/messages`, 200, { text: 'Hello', key: randomUUID() });
    expect(failed).toMatchObject({ status: 'FAILED' });
    expect((await chats('How much is the sofa'))[0].waitingSince).not.toBeNull();
    await crm.call(priya.token, 'post', `/crm/inbox/${chat.id}/messages`, 200, { text: 'Hello', key: randomUUID() });
    expect(send.mock.calls.at(-1)![1]).toMatchObject({ to: `ravi_k-${tail}`, subject: 'Re: Sofa price', headers: { References: hers.messageIdHeader } });
  });

  it('says when the sender could not be checked', async () => {
    if (!E2E_DB_ENABLED) return;
    await mail(`forged-${randomUUID().slice(0, 6)}@example.com`, 'Change of bank', 'Pay us here', { authResults: { dmarc: 'FAIL' } });
    await sweep();
    const [chat] = await chats('Change of bank');
    expect((await crm.call(crm.owner.token, 'get', `/crm/inbox/${chat.id}`, 200)).messages[0].body).toMatch(/^Not checked: /);
  });

  it('gives the files of a mail from where mail keeps them', async () => {
    if (!E2E_DB_ENABLED) return;
    const from = `files-${randomUUID().slice(0, 6)}@example.com`;
    const received = await mail(from, 'Drawing', 'See the drawing');
    await db(() => crm.prisma.mailAttachment.create({ data: { messageId: received.id, companyId: crm.owner.companyId, filename: 'drawing.pdf', contentType: 'application/pdf', sizeBytes: 4, storageKey: `tenant-${crm.owner.companyId}/mail/x/drawing.pdf` } }));
    jest.spyOn(app.get(StorageService, { strict: false }), 'readBuffer').mockResolvedValueOnce(Buffer.from('%PDF'));
    await sweep();
    const [chat] = await chats('See the drawing');
    // The list shows the mail's words, not its file.
    expect(chat.last).toMatchObject({ kind: 'email', body: expect.stringContaining('See the drawing') });
    const file = (await crm.call(crm.owner.token, 'get', `/crm/inbox/${chat.id}`, 200)).messages.find((one: Json) => one.kind === 'document');
    const res = await crm.send(crm.owner.token, 'get', `/crm/inbox/${chat.id}/messages/${file.id}/file`);
    expect([res.status, res.headers['content-type']]).toEqual([200, 'application/pdf']);
    // A page or a program is not handed out, whoever mailed it.
    await db(() => crm.prisma.crmMessage.update({ where: { id: file.id }, data: { fileName: 'invoice.html' } }));
    jest.spyOn(app.get(StorageService, { strict: false }), 'readBuffer').mockResolvedValueOnce(Buffer.from('<script></script>'));
    expect((await crm.send(crm.owner.token, 'get', `/crm/inbox/${chat.id}/messages/${file.id}/file`)).status).toBe(400);
  });
});
