import { createSign, generateKeyPairSync, randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import request = require('supertest');
import { MailService } from '../src/common/mail/mail.service';
import { snsStringToSign, type SnsMessage } from '../src/common/mail/sns-message';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { EmailCustomerSender } from '../src/common/workflow-engine/dispatch/email-customer-sender';
import { addressRef } from '../src/modules/email-senders/platform-communications.service';
import { SnsGateService } from '../src/modules/email-senders/sns-gate.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const TOPIC = 'arn:aws:sns:ap-south-1:123456789012:e2e-ses-events';

type Item = { source: 'system' | 'business'; id: string; recipient: string; subject: string | null; status: string; type: string; template: string | null; companyName: string | null };
type List = { items: Item[]; byStatus: Record<string, number>; nextCursor: string | null };
type Detail = { html: string | null; noBody: string | null; from: string | null; fromName: string | null; replyTo: string | null; status: string; attachments: string[]; document: { type: string } | null };
type Person = { email: string; name: string | null; source: string; blockedFor: string[]; recentCount: number; workspaces: { name: string | null }[] };

/**
 * The Control Center's "No-reply mail" and "People" over real HTTP and the real database, connected as the
 * row-level-security role: an invitation, an invoice, a payment reminder and a password code sent from the
 * platform address are all listed with full recipients, only mail that may keep text has it, delivery events
 * move their status, and every opening is audited.
 */
describe('Platform no-reply mail (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ctx: Awaited<ReturnType<typeof seedWorkflowMasterData>>;
  let tenant: ReturnType<typeof authed>;
  let admin: ReturnType<typeof authed>;
  let companyName: string;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  const previousMfa = process.env.PLATFORM_ADMIN_MFA_REQUIRED;
  const tag = randomUUID().replace(/-/g, '').slice(0, 10);
  const invitee = `invitee-${tag}@e2e.local`;
  const reminded = `reminded-${tag}@e2e.local`;
  const coder = `coder-${tag}@e2e.local`;
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  jest.setTimeout(240_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const find = async (query: string) => ok<List>(await admin.get(`/api/v1/platform/no-reply-mail?${query}`)).items;

  const post = (providerMessageId: string, body: object) => {
    const message = {
      Type: 'Notification', MessageId: `e2e-${randomUUID()}`, TopicArn: TOPIC, Timestamp: new Date().toISOString(), SignatureVersion: '2', Signature: '',
      SigningCertURL: 'https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-e2e.pem',
      Message: JSON.stringify({ mail: { messageId: providerMessageId, timestamp: new Date().toISOString(), tags: { kind: ['business'], company: [ctx.companyId] } }, ...body }),
    } as SnsMessage;
    message.Signature = createSign('RSA-SHA256').update(snsStringToSign(message), 'utf8').sign(privateKey, 'base64');
    return request(app.getHttpServer()).post('/api/v1/webhooks/ses/events').set('Content-Type', 'text/plain').set('x-amz-sns-message-type', 'Notification').send(JSON.stringify(message));
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.SES_EVENTS_TOPIC_ARN = TOPIC;
    process.env.PLATFORM_ADMIN_EMAILS = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
    process.env.PLATFORM_ADMIN_MFA_REQUIRED = 'false';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    app.get(SnsGateService).fetchCertificate = async () => publicKey.export({ type: 'spki', format: 'pem' }).toString();
    ctx = await seedWorkflowMasterData(app);
    tenant = authed(app, ctx.token);
    admin = authed(app, (await login(app)).accessToken);
    await activateBooks(app, ctx);
    companyName = (await asSystem(() => prisma.company.findUniqueOrThrow({ where: { id: ctx.companyId } }))).companyName;
  });

  afterAll(async () => {
    delete process.env.SES_EVENTS_TOPIC_ARN;
    process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    process.env.PLATFORM_ADMIN_MFA_REQUIRED = previousMfa;
    if (app) await app.close();
  });

  it('lists an invitation, an invoice, a payment reminder and a code, with full addresses', async () => {
    if (!E2E_DB_ENABLED) return;
    const role = await asSystem(() => prisma.role.findFirstOrThrow({ where: { name: 'SALES' } }));
    ok(await tenant.post('/api/v1/users/invite').send({ email: invitee, name: 'Invited Person', roleId: role.id, shopId: ctx.shopId }));
    const invoice = ok<{ id: string }>(await tenant.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: todayDateString(), items: [{ description: 'Consulting', quantity: 1, unitPrice: 1000, gstRate: 18 }] }));
    ok(await tenant.post(`/api/v1/invoices/${invoice.id}/send`).send({ cc: ['accounts@e2e.local'] }));
    const quote = ok<{ id: string }>(await tenant.post('/api/v1/sales-quotations').send({ customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 1, unitPrice: 100 }] }));
    ok(await tenant.post(`/api/v1/sales-quotations/${quote.id}/send`).send({}));
    await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () =>
      app.get(EmailCustomerSender).send({ companyId: ctx.companyId, customerId: ctx.customerId, channel: 'EMAIL', tone: 'firm', invoiceNumber: 'INV-E2E', balanceDue: 1180, address: reminded }),
    );
    await app.get(MailService).sendPasswordResetOtp({ to: coder.toUpperCase(), userName: 'Coder', otpCode: '482913', expiresMinutes: 10 });

    const invitation = (await find(`q=${invitee}`))[0];
    expect(invitation).toMatchObject({ source: 'system', recipient: invitee, type: 'invitation', status: 'sent', companyName });
    const reminder = (await find(`q=${reminded}`))[0];
    expect(reminder).toMatchObject({ source: 'system', type: 'reminder', companyName });
    const code = (await find(`q=${coder}`))[0];
    expect(code).toMatchObject({ source: 'system', recipient: coder, type: 'code' });
    const documents = await find(`company=${ctx.companyId}&type=document`);
    expect(documents.length).toBeGreaterThan(0);
    expect(documents.every((d) => d.source === 'business' && d.companyName === companyName)).toBe(true);
    expect(documents.map((d) => d.template)).toContain('sales_quotation_customer');
    expect((await find(`company=${ctx.companyId}&type=other`)).map((d) => d.template)).toEqual([]);
    // Both logs come back together.
    const everything = await find(`company=${ctx.companyId}`);
    expect(new Set(everything.map((i) => i.source))).toEqual(new Set(['system', 'business']));
  });

  it('never stored the text of the invitation or the code', async () => {
    if (!E2E_DB_ENABLED) return;
    const rows = await asSystem(() => prisma.systemEmailMessage.findMany({ where: { recipient: { in: [invitee, coder], mode: 'insensitive' } } }));
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).toMatchObject({ bodyHtml: null, sensitive: true });
      expect(JSON.stringify(row)).not.toContain('482913');
    }
  });

  it('opens them: text only where it may be kept, and each opening audited', async () => {
    if (!E2E_DB_ENABLED) return;
    const open = async (item: Item) => ok<Detail>(await admin.get(`/api/v1/platform/no-reply-mail/${item.source}/${item.id}`));
    const invitation = await open((await find(`q=${invitee}`))[0]);
    expect(invitation).toMatchObject({ html: null, noBody: 'never_stored', fromName: `${companyName} via SoftdigitIMS` });
    const code = (await find(`q=${coder}`))[0];
    const opened = await open(code);
    expect(opened.html).toBeNull();
    expect(JSON.stringify(opened)).not.toContain('482913');
    const documents = await find(`company=${ctx.companyId}&type=document`);
    const quotation = await open(documents.find((d) => d.template === 'sales_quotation_customer') as Item);
    expect(quotation).toMatchObject({ html: null, noBody: 'private_link' });
    const invoiceMail = await open(documents.find((d) => d.template === 'invoice_created') as Item);
    expect(invoiceMail.html).toContain('<!doctype html>');
    expect(invoiceMail.html).toContain('Content-Security-Policy');
    expect(invoiceMail.html).not.toMatch(/<script|href=/i);
    expect(invoiceMail.from).toContain('@');
    expect(invoiceMail.attachments.length).toBe(1);
    const reminder = await open((await find(`q=${reminded}`))[0]);
    expect(reminder.html).toContain('INV-E2E');
    const audited = await asSystem(() => prisma.auditLog.count({ where: { entityId: `${code.source}:${code.id}` } }));
    const platformTrail = await asSystem(() => prisma.platformAuditLog.count({ where: { platformAction: 'platform_email_view', entityId: `${code.source}:${code.id}` } }));
    expect(platformTrail).toBe(1);
    expect(audited).toBe(0);
    expect((await admin.get(`/api/v1/platform/no-reply-mail/system/${randomUUID()}`)).status).toBe(404);
    expect((await tenant.get('/api/v1/platform/no-reply-mail')).status).toBe(403);
    expect((await tenant.get('/api/v1/platform/mail-people')).status).toBe(403);
  });

  it('moves a message to delivered and bounced from the provider events', async () => {
    if (!E2E_DB_ENABLED) return;
    const providerIds = { invitation: `ses-${randomUUID()}`, reminder: `ses-${randomUUID()}` };
    // The test transport returns no provider id: stand one in, as Amazon SES would have.
    await asSystem(() => prisma.systemEmailMessage.updateMany({ where: { recipient: invitee }, data: { providerMessageId: providerIds.invitation } }));
    await asSystem(() => prisma.systemEmailMessage.updateMany({ where: { recipient: reminded }, data: { providerMessageId: providerIds.reminder } }));
    expect((await post(providerIds.invitation, { eventType: 'Delivery', delivery: { recipients: [invitee] } })).status).toBe(200);
    expect((await post(providerIds.reminder, { eventType: 'Bounce', bounce: { bounceType: 'Permanent', bounceSubType: 'General', bouncedRecipients: [{ emailAddress: reminded, diagnosticCode: 'smtp; 550 user unknown' }] } })).status).toBe(200);
    expect((await find(`q=${invitee}`))[0].status).toBe('delivered');
    expect((await find(`q=${reminded}&status=bounced`))[0].status).toBe('bounced');
    expect(await find(`q=${reminded}&status=delivered`)).toHaveLength(0);
  });

  it('pages without repeating or skipping when both logs share a moment', async () => {
    if (!E2E_DB_ENABLED) return;
    const moment = new Date('2026-01-15T10:00:00.000Z');
    const marker = `tie-${tag}`;
    await asSystem(async () => {
      for (let i = 0; i < 30; i += 1) {
        await prisma.systemEmailMessage.create({ data: { kind: 'platform', template: 'account_notice', recipient: `${marker}-s${i}@e2e.local`, subject: 'Tie', status: 'SENT', createdAt: moment } });
        await prisma.documentEmailOutbox.create({ data: { entityType: 'rfq', documentNumber: 'T', templateId: 'rfq_invite', companyId: ctx.companyId, recipient: `${marker}-b${i}@e2e.local`, status: 'SENT', senderMode: 'relay', payloadJson: {}, createdAt: moment } });
      }
    });
    const range = `q=${marker}&from=2026-01-01&to=2026-01-31`;
    const first = ok<List>(await admin.get(`/api/v1/platform/no-reply-mail?${range}`));
    expect(first.items).toHaveLength(50);
    expect(first.byStatus).toEqual({ sent: 60 });
    const second = ok<List>(await admin.get(`/api/v1/platform/no-reply-mail?${range}&cursor=${first.nextCursor}`));
    expect(second.items).toHaveLength(10);
    expect(second.nextCursor).toBeNull();
    expect(new Set([...first.items, ...second.items].map((i) => i.id)).size).toBe(60);
    const hidden = ok<Detail>(await admin.get(`/api/v1/platform/no-reply-mail/business/${first.items.concat(second.items).find((i) => i.source === 'business')?.id}`));
    expect(hidden).toMatchObject({ html: null, noBody: 'private_link' });
  });

  it('lists people from the log, the accounts and the block lists, and opens one person', async () => {
    if (!E2E_DB_ENABLED) return;
    type People = { items: Person[]; nextCursor: string | null };
    const person = async (q: string, filter = 'all') => ok<People>(await admin.get(`/api/v1/platform/mail-people?q=${encodeURIComponent(q)}&filter=${filter}`)).items;
    const [contact] = await person(reminded);
    expect(contact).toMatchObject({ email: reminded, source: 'workspace_contact', blockedFor: ['BOUNCE'], recentCount: 1 });
    expect(contact.workspaces.map((w) => w.name)).toEqual([companyName]);
    expect((await person(tag, 'bounced')).map((p) => p.email)).toContain(reminded);
    expect((await person('admin@retailims.com', 'accounts'))[0]).toMatchObject({ source: 'account' });
    // A customer who was never mailed is not listed.
    await asSystem(() => prisma.customer.create({ data: { customerCode: `NM-${tag}`, customerName: 'Never Mailed', email: `never-${tag}@e2e.local`, shopId: ctx.shopId } }));
    expect(await person(`never-${tag}`)).toHaveLength(0);
    const opened = ok<{ person: Person; emails: { type: string }[] }>(await admin.get(`/api/v1/platform/mail-people/${encodeURIComponent(reminded)}`));
    expect(opened.emails.map((e) => e.type)).toEqual(['reminder']);
    const trail = (platformAction: string, address: string) =>
      asSystem(() => prisma.platformAuditLog.count({ where: { platformAction, entityId: addressRef(address) } }));
    expect(await trail('platform_mail_person_view', reminded)).toBe(1);
    // A whole address typed into either search is recorded; part of one is not.
    const before = await trail('platform_mail_address_search', coder);
    await person(coder);
    expect(await trail('platform_mail_address_search', coder)).toBe(before + 1);
    expect(await trail('platform_mail_address_search', tag)).toBe(0);
  });
});
