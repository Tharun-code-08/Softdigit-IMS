import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { MailService } from '../src/common/mail/mail.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { EmailCaptureService } from '../src/modules/crm/inbox/email-capture.service';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { WorkspaceMailService } from '../src/modules/email-senders/workspace-mail.service';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

/** Mail that staff start, and its templates (#1171). Nothing is really sent. */
describe('starting an email (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let [priya, arun] = [] as unknown as Person[];
  let sent: jest.SpyInstance;
  jest.setTimeout(240_000);
  const features = { ...STARTER_SETUP.features, inbox: true, email: true };
  const db = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const mail = (as: string, status: number, body: Json) => crm.call(as, 'post', '/crm/emails', status, { subject: 'Your enquiry', text: 'We have the chairs.', key: randomUUID(), ...body });
  const address = () => `buyer-${randomUUID().slice(0, 8)}@example.com`;

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    sent = jest.spyOn(app.get(MailService, { strict: false }), 'sendTenantMail').mockImplementation(async (_company, args) => ({ messageId: `<${randomUUID()}@out.test>`, providerMessageId: randomUUID(), to: args.to, from: 'shop@mail.test', accepted: [args.to], rejected: [] } as never));
    crm = await crmCompany(app);
    [priya, arun] = [await crm.person('Priya'), await crm.person('Arun')];
    jest.spyOn(app.get(WorkspaceMailService, { strict: false }), 'receivingAddress').mockResolvedValue('acme@mail.test');
    await crm.publish({ features });
  });
  beforeEach(() => sent?.mockClear());
  afterAll(async () => { if (app) await app.close(); });

  it('goes once, stands in the inbox and in the history, and the answer comes back to whoever wrote', async () => {
    if (!E2E_DB_ENABLED) return;
    const email = address();
    const lead = await crm.lead(priya.token, { name: 'Ravi Kumar', email });
    const key = randomUUID();
    const first = await mail(priya.token, 200, { leadId: lead.id, key });
    expect(await mail(priya.token, 200, { leadId: lead.id, key })).toMatchObject({ chatId: first.chatId, status: 'SENT' });
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent.mock.calls[0][1]).toMatchObject({ to: email, subject: 'Your enquiry', text: 'We have the chairs.', replyTo: 'acme@mail.test' });
    const chat = await crm.call(priya.token, 'get', `/crm/inbox/${first.chatId}`, 200);
    expect(chat).toMatchObject({ channel: 'EMAIL', owner: { id: priya.id }, shop: { id: crm.shopA }, lead: { id: lead.id }, messages: [{ direction: 'OUT', body: 'Your enquiry\n\nWe have the chairs.', by: 'Priya' }] });
    const now = await crm.call(priya.token, 'get', `/crm/leads/${lead.id}`, 200);
    expect(now.timeline.filter((one: Json) => one.type === 'EMAIL')).toMatchObject([{ data: { subject: 'Your enquiry' }, by: 'Priya' }]);
    expect(now.statusKey).toBe('attempting');

    // Written again from the chat before they answered: it follows the first one.
    await crm.call(priya.token, 'post', `/crm/inbox/${first.chatId}/messages`, 200, { text: 'Still interested?', key: randomUUID() });
    const ours = await db(() => crm.prisma.mailMessage.findFirstOrThrow({ where: { toEmails: { has: email }, direction: 'OUTBOUND' }, orderBy: { receivedAt: 'asc' } }));
    expect(sent.mock.calls[1][1]).toMatchObject({ to: email, subject: 'Re: Your enquiry', text: 'Still interested?', headers: { 'In-Reply-To': ours.messageIdHeader } });

    // Their answer, as the receiving part keeps it: in the conversation in Mail that was made for ours.
    const thread = await db(() => crm.prisma.mailThread.findFirstOrThrow({ where: { counterpartyEmail: email }, include: { messages: { orderBy: { receivedAt: 'asc' } } } }));
    expect(thread).toMatchObject({ subject: 'Your enquiry', messages: [{ direction: 'OUTBOUND', textBody: 'We have the chairs.' }, { direction: 'OUTBOUND', textBody: 'Still interested?' }] });
    await db(() => crm.prisma.mailMessage.create({ data: { companyId: crm.owner.companyId, threadId: thread.id, direction: 'INBOUND', fromEmail: email, toEmails: ['acme@mail.test'], subject: 'Re: Your enquiry', textBody: 'How much are they?', messageIdHeader: `<${randomUUID()}@mail.test>`, receivedAt: new Date() } }));
    await app.get(EmailCaptureService, { strict: false }).sweep(new Date(Date.now() + 3 * 60_000));
    expect((await crm.call(priya.token, 'get', `/crm/inbox/${first.chatId}`, 200)).messages.at(-1)).toMatchObject({ direction: 'IN', body: expect.stringContaining('How much are they?') });
  });

  it('is refused to whoever said stop, without an address, and for what the writer may not see', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token, { email: address() });
    await mail(arun.token, 404, { leadId: lead.id });
    await mail(arun.token, 404, { contactId: lead.contactId });
    await mail(priya.token, 400, { leadId: lead.id, contactId: lead.contactId });
    await mail(priya.token, 400, {});
    expect(await mail(priya.token, 400, { leadId: (await crm.lead(priya.token)).id })).toMatchObject({ code: 'NO_EMAIL' });
    await crm.call(priya.token, 'post', `/crm/leads/${lead.id}/permissions`, 200, { given: false, agreed: [{ channel: 'EMAIL', purpose: 'ENQUIRY' }] });
    expect(await mail(priya.token, 409, { leadId: lead.id })).toMatchObject({ code: 'STOPPED' });
    expect(sent).not.toHaveBeenCalled();
    await crm.publish({ features: { ...features, email: false } });
    await mail(priya.token, 403, { leadId: lead.id });
    await crm.publish({ features });
  });

  it('does not write into a colleague\'s chat, and a line break in the subject is no second line', async () => {
    if (!E2E_DB_ENABLED) return;
    const email = address();
    await mail(priya.token, 200, { leadId: (await crm.lead(priya.token, { email })).id, subject: 'Hello\r\nBcc: all@example.com' });
    expect(sent.mock.calls[0][1].subject).toBe('Hello Bcc: all@example.com');
    const his = await crm.lead(arun.token, { email });
    expect(await mail(arun.token, 409, { leadId: his.id })).toMatchObject({ code: 'COLLEAGUES_CHAT' });
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('templates: the owner writes them, staff get them filled in', async () => {
    if (!E2E_DB_ENABLED) return;
    const text = { name: 'Price', subject: 'About {{need}}', body: 'Dear {{name}},\n\nwe have {{need}} for {{company}}.\n\n{{staff}}, {{shop}}' };
    await crm.call(priya.token, 'post', '/crm/email-templates', 403, text);
    expect((await crm.call(crm.owner.token, 'post', '/crm/email-templates', 400, { ...text, body: '{{price}}' })).message).toContain('{{price}}');
    const made = await crm.call(crm.owner.token, 'post', '/crm/email-templates', 201, text);
    const lead = await crm.lead(priya.token, { name: 'Ravi', organisation: 'Kumar Traders', need: '20 chairs', email: address() });
    const filled = await crm.call(priya.token, 'get', `/crm/email-templates/${made.id}/filled?leadId=${lead.id}`, 200);
    expect(filled).toMatchObject({ subject: 'About 20 chairs', text: expect.stringMatching(/^Dear Ravi,\n\nwe have 20 chairs for Kumar Traders\.\n\nPriya, /) });
    await crm.call(arun.token, 'get', `/crm/email-templates/${made.id}/filled?leadId=${lead.id}`, 404);
    expect(await crm.call(crm.owner.token, 'patch', `/crm/email-templates/${made.id}`, 200, { name: 'Price list' })).toMatchObject({ name: 'Price list', subject: text.subject });
    const other = await crmCompany(app);
    await other.publish({ features });
    expect(await other.call(other.owner.token, 'get', '/crm/email-templates', 200)).toEqual([]);
    await other.call(other.owner.token, 'delete', `/crm/email-templates/${made.id}`, 404);
    await crm.call(crm.owner.token, 'delete', `/crm/email-templates/${made.id}`, 200);
    expect(await crm.call(priya.token, 'get', '/crm/email-templates', 200)).toEqual([]);
  });
});
