import { createSign, generateKeyPairSync, randomUUID } from 'crypto';
import { Logger, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentEmailStatus, RoleName } from '@prisma/client';
import type Redis from 'ioredis';
import request = require('supertest');
import type { Response } from 'supertest';
import { REDIS_CLIENT } from '../src/common/cache/redis.provider';
import { purgeEmailLogs } from '../src/common/mail/email-log-retention';
import { snsStringToSign, type SnsMessage } from '../src/common/mail/sns-message';
import { EmailCustomerSender } from '../src/common/workflow-engine/dispatch/email-customer-sender';
import { SnsGateService } from '../src/modules/email-senders/sns-gate.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
const TOPIC = 'arn:aws:sns:ap-south-1:123456789012:e2e-no-reply-mail';

type Item = { source: 'system' | 'business'; id: string; type: string; template: string | null; recipient: string; status: string; companyId: string | null; companyName: string | null; subject: string | null };
type Page = { items: Item[]; nextCursor: string | null; byStatus: Record<string, number>; from: string; retentionDays: number };
type Detail = {
  source: string;
  type: string;
  template: string | null;
  status: string;
  to: string;
  from: { email: string; name: string | null } | null;
  replyTo: string | null;
  body: { html: string } | null;
  bodyNote: { code: string; text: string };
  document: { number: string | null } | null;
  attachments: string[];
  timeline: Array<{ event: string }>;
};
type Person = { email: string; name: string | null; sources: string[]; tips: boolean | null; news: boolean | null; suppressed: { global: string | null; workspaces: number }; last30Days: number };

/**
 * Communications, No-reply mail and People over real HTTP and the real database, as the app's own non-superuser role
 * (row-level security enforced): an invitation, a quotation, a dunning step and a sign-in code all show up with full
 * addresses, the right type and the status Amazon SES reported; codes and invitations show no text; pages hold across
 * equal times and both logs; people come from accounts, billing contacts, blocks and customers that got no-reply mail.
 */
describe('No-reply mail and People in the Control Center (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: Redis;
  let a: WorkflowContext;
  let b: WorkflowContext;
  const tag = randomUUID().slice(0, 8);
  const messageIds: string[] = [];
  const looseAddresses: string[] = [];
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  jest.setTimeout(300_000);

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const admin = async () => authed(app, (await login(app)).accessToken);
  const audits = (platformAction: string, since: Date) => prisma.platformAuditLog.findMany({ where: { platformAction, createdAt: { gte: since } } });
  const waitFor = async <T>(read: () => Promise<T | null>, what: string): Promise<T> => {
    for (let i = 0; i < 50; i += 1) {
      const found = await read();
      if (found) return found;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Timed out waiting for ${what}`);
  };

  const sns = (body: object, mail: object): SnsMessage => {
    const message = {
      Type: 'Notification',
      MessageId: `e2e-${randomUUID()}`,
      TopicArn: TOPIC,
      Message: JSON.stringify({ mail: { timestamp: new Date().toISOString(), ...mail }, ...body }),
      Timestamp: new Date().toISOString(),
      SignatureVersion: '2',
      Signature: '',
      SigningCertURL: 'https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-e2e.pem',
    } as SnsMessage;
    message.Signature = createSign('RSA-SHA256').update(snsStringToSign(message), 'utf8').sign(privateKey, 'base64');
    messageIds.push(message.MessageId);
    return message;
  };
  const postEvent = (message: SnsMessage) =>
    request(app.getHttpServer()).post('/api/v1/webhooks/ses/events').set('Content-Type', 'text/plain; charset=UTF-8').set('x-amz-sns-message-type', 'Notification').send(JSON.stringify(message)).expect(200);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    process.env.MFA_REQUIRED_ROLES = '';
    process.env.SES_EVENTS_TOPIC_ARN = TOPIC;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    redis = app.get(REDIS_CLIENT);
    app.get(SnsGateService).fetchCertificate = async () => publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const config = app.get(ConfigService);
    const get = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) => {
      if (key === 'PLATFORM_ADMIN_MFA_REQUIRED') return 'false';
      return (get as (k: string, ...r: unknown[]) => unknown)(key, ...rest);
    }) as typeof config.get);
    a = await seedWorkflowMasterData(app);
    b = await seedWorkflowMasterData(app);
  });

  afterAll(async () => {
    process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    delete process.env.SES_EVENTS_TOPIC_ARN;
    jest.restoreAllMocks();
    if (!app) return;
    if (messageIds.length) await redis.del(...messageIds.map((id) => `sns-message:${id}`));
    await prisma.systemEmailMessage.deleteMany({ where: { recipient: { contains: tag } } });
    await prisma.emailSuppression.deleteMany({ where: { email: { in: looseAddresses } } });
    await app.close();
  });

  it('refuses every new route to a tenant user', async () => {
    if (!E2E_DB_ENABLED) return;
    const owner = authed(app, a.token);
    for (const path of ['no-reply-mail', `no-reply-mail/system/${randomUUID()}`, 'mail-people', `mail-people/${encodeURIComponent(a.user.email)}`]) {
      expect([path, (await owner.get(`/api/v1/platform/${path}`)).status]).toEqual([path, 403]);
    }
  });

  it('shows an invitation, a quotation, a dunning step and a sign-in code with full addresses, types and the provider’s status; never the text of the code or the invitation', async () => {
    if (!E2E_DB_ENABLED) return;
    const since = new Date();
    const owner = authed(app, a.token);
    const invitee = `Invitee-${tag}@E2E.local`;
    const dunningTo = `payables-${tag}@e2e.local`;

    // 1. A team invitation from a workspace with no sender of its own: the platform address, as "<Shop> via SoftdigitIMS".
    const sales = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } });
    ok(await owner.post('/api/v1/users/invite').send({ email: invitee, roleId: sales.id, shopId: a.shopId }));
    const invite = await waitFor(() => prisma.systemEmailMessage.findFirst({ where: { recipient: invitee.toLowerCase(), template: 'user_invite' } }), 'the invitation row');

    // 2. A quotation, sent from the document.
    const customer = await prisma.customer.findUniqueOrThrow({ where: { id: a.customerId }, select: { email: true } });
    const quote = ok<{ id: string }>(await owner.post('/api/v1/sales-quotations').send({ customerId: a.customerId, items: [{ productId: a.productId, quantity: 1, unitPrice: 100 }] }));
    ok(await owner.post(`/api/v1/sales-quotations/${quote.id}/send`).send({}));
    const quotation = await waitFor(() => prisma.documentEmailOutbox.findFirst({ where: { companyId: a.companyId, entityId: quote.id, senderMode: 'relay' } }), 'the quotation row');

    // 3. A dunning step's email, through the dunning email sender.
    const step = await app.get(EmailCustomerSender).send({ companyId: a.companyId, customerId: a.customerId, channel: 'EMAIL', tone: 'firm', invoiceNumber: `INV-${tag}`, balanceDue: 1200, address: dunningTo });
    expect(step).toMatchObject({ sent: true });
    const dunning = await waitFor(() => prisma.systemEmailMessage.findFirst({ where: { recipient: dunningTo, template: 'dunning' } }), 'the dunning row');

    // 4. A sign-in (password reset) code.
    await request(app.getHttpServer()).post('/api/v1/auth/password-reset/request').send({ email: a.user.email, method: 'otp' }).expect((res) => expect(res.status).toBeLessThan(300));
    const code = await waitFor(() => prisma.systemEmailMessage.findFirst({ where: { recipient: a.user.email.toLowerCase(), template: 'password_reset_otp', createdAt: { gte: since } } }), 'the code row');

    // 5. What Amazon SES reports: delivered for three, a bounce for the dunning email.
    const ids = { invite: `ses-${randomUUID()}`, quotation: `ses-${randomUUID()}`, dunning: `ses-${randomUUID()}`, code: `ses-${randomUUID()}` };
    await prisma.systemEmailMessage.update({ where: { id: invite.id }, data: { providerMessageId: ids.invite } });
    await prisma.documentEmailOutbox.update({ where: { id: quotation.id }, data: { providerMessageId: ids.quotation } });
    await prisma.systemEmailMessage.update({ where: { id: dunning.id }, data: { providerMessageId: ids.dunning } });
    await prisma.systemEmailMessage.update({ where: { id: code.id }, data: { providerMessageId: ids.code } });
    const business = (id: string, to: string) => ({ messageId: id, destination: [to], tags: { kind: ['business'], company: [a.companyId] } });
    await postEvent(sns({ eventType: 'Delivery', delivery: { recipients: [invitee] } }, business(ids.invite, invitee)));
    await postEvent(sns({ eventType: 'Delivery', delivery: { recipients: [customer.email] } }, business(ids.quotation, customer.email as string)));
    await postEvent(sns({ eventType: 'Delivery', delivery: { recipients: [a.user.email] } }, { messageId: ids.code, destination: [a.user.email], tags: { kind: ['platform'] } }));
    await postEvent(
      sns({ eventType: 'Bounce', bounce: { bounceType: 'Permanent', bounceSubType: 'General', bouncedRecipients: [{ emailAddress: dunningTo, diagnosticCode: 'smtp; 550 5.1.1 user unknown' }] } }, business(ids.dunning, dunningTo)),
    );

    // All four in the Control Center, with full addresses, the right type and status.
    const api = await admin();
    const page = ok<Page>(await api.get('/api/v1/platform/no-reply-mail').query({ from: since.toISOString(), limit: 100 }));
    const find = (source: string, id: string) => page.items.find((i) => i.source === source && i.id === id);
    expect(find('system', invite.id)).toMatchObject({ type: 'business', template: 'user_invite', recipient: invitee.toLowerCase(), status: 'DELIVERED', companyId: a.companyId });
    expect(find('business', quotation.id)).toMatchObject({ type: 'business', template: 'sales_quotation_customer', recipient: customer.email, status: 'DELIVERED', companyId: a.companyId });
    expect(find('system', dunning.id)).toMatchObject({ type: 'business', template: 'dunning', recipient: dunningTo, status: 'BOUNCED', companyId: a.companyId });
    expect(find('system', code.id)).toMatchObject({ type: 'security', template: 'password_reset_otp', recipient: a.user.email.toLowerCase(), status: 'DELIVERED', companyId: null });
    expect(find('system', code.id)?.subject).not.toMatch(/\d{6}/);

    // Opened: no text for the code, the invitation or the quotation (it carries a sign-in link); the dunning email's text, cleaned.
    const open = (source: string, id: string) => api.get(`/api/v1/platform/no-reply-mail/${source}/${id}`).then((res) => ok<Detail>(res));
    const codeMail = await open('system', code.id);
    expect(codeMail).toMatchObject({ body: null, bodyNote: { code: 'security' }, to: a.user.email.toLowerCase() });
    expect(JSON.stringify(codeMail)).not.toMatch(/\b\d{6}\b/);
    expect(await open('system', invite.id)).toMatchObject({ body: null, bodyNote: { code: 'not-stored' } });
    const quotationMail = await open('business', quotation.id);
    expect(quotationMail).toMatchObject({ body: null, bodyNote: { code: 'sign-in-link' }, to: customer.email });
    expect(quotationMail.from?.name).toContain('via SoftdigitIMS');
    expect(quotationMail.timeline.map((e) => e.event)).toEqual(['created', 'sent', 'delivered']);
    const dunningMail = await open('system', dunning.id);
    expect(dunningMail).toMatchObject({ status: 'BOUNCED', bodyNote: { code: 'shown' } });
    expect(dunningMail.body?.html).toContain(`INV-${tag}`);
    expect(dunningMail.body?.html).not.toMatch(/<script|href=/i);
    expect(dunningMail.from).toMatchObject({ email: expect.stringContaining('@') });
    expect(dunningMail.from?.name).toContain('via SoftdigitIMS');
    expect(dunningMail.timeline.at(-1)).toMatchObject({ event: 'bounced' });

    // Each opening is on the platform trail, and on no workspace's own trail.
    const views = await audits('platform_no_reply_mail_view', since);
    expect(views.map((v) => v.entityId).sort()).toEqual([code.id, invite.id, quotation.id, dunning.id].sort());
    expect(await prisma.auditLog.count({ where: { entityId: { in: [code.id, invite.id, quotation.id, dunning.id] } } })).toBe(0);

    // Searching for one exact address is recorded too, without the address itself.
    const searched = ok<Page>(await api.get('/api/v1/platform/no-reply-mail').query({ q: dunningTo.toUpperCase() }));
    expect(searched.items.map((i) => i.id)).toEqual([dunning.id]);
    const search = await audits('platform_no_reply_mail_search', since);
    expect(search).toHaveLength(1);
    expect(JSON.stringify(search)).not.toContain(dunningTo);
  });

  it('shows the text of a one-click invoice email', async () => {
    if (!E2E_DB_ENABLED) return;
    await activateBooks(app, a);
    const owner = authed(app, a.token);
    const invoice = ok<{ id: string; invoiceNumber: string }>(
      await owner.post('/api/v1/invoices').send({ shopId: a.shopId, customerId: a.customerId, invoiceDate: todayDateString(), items: [{ description: 'Consulting', quantity: 1, unitPrice: 1000, gstRate: 18 }] }),
    );
    // Sent with one click (no changes): the same email as the automatic one sent when it was issued, so it is that one.
    const sent = ok<{ outboxId?: string }>(await owner.post(`/api/v1/invoices/${invoice.id}/send`).send({}));
    const row = await waitFor(() => prisma.documentEmailOutbox.findFirst({ where: { id: sent.outboxId, entityId: invoice.id, senderMode: 'relay' } }), 'the invoice row');
    expect(row.bodyHtml).toBeNull();
    const mail = ok<Detail>(await (await admin()).get(`/api/v1/platform/no-reply-mail/business/${row.id}`));
    expect(mail.bodyNote.code).toBe('shown');
    expect(mail.body?.html).toContain(invoice.invoiceNumber);
    expect(mail.document?.number).toBe(invoice.invoiceNumber);
    expect(mail.attachments).toHaveLength(1);
  });

  it('pages across equal times and both logs with no gap or repeat, and reads both workspaces under row-level security', async () => {
    if (!E2E_DB_ENABLED) return;
    // The proof only means something for a role that row-level security applies to (CI's retail_app).
    const [role] = await prisma.$queryRaw<Array<{ bypasses: boolean }>>`SELECT (rolsuper OR rolbypassrls) AS bypasses FROM pg_roles WHERE rolname = current_user`;
    expect(role.bypasses).toBe(false);

    const at = new Date(Date.now() - 60_000);
    const to = (n: number) => `page${n}-${tag}@paging.test`;
    const system = await Promise.all(
      [a.companyId, b.companyId, null].map((companyId, n) =>
        prisma.systemEmailMessage.create({ data: { kind: companyId ? 'business' : 'platform', template: 'account_notice', recipient: to(n), subject: `System ${n}`, companyId, status: 'SENT', sentAt: at, createdAt: at } }),
      ),
    );
    const outbox = (n: number, companyId: string, over: Record<string, unknown> = {}) =>
      prisma.documentEmailOutbox.create({
        data: { entityType: 'invoice', documentNumber: `PG-${n}`, templateId: 'invoice_created', companyId, recipient: to(n), status: DocumentEmailStatus.SENT, payloadJson: {}, senderMode: 'relay', createdAt: at, ...over },
      });
    const business = await Promise.all([outbox(3, a.companyId), outbox(4, b.companyId, { status: DocumentEmailStatus.PENDING_SEND }), outbox(5, b.companyId, { status: DocumentEmailStatus.FAILED, failureCode: 'SUPPRESSED' })]);
    // A workspace's own mail server is not the platform address: never listed.
    const own = await outbox(6, a.companyId, { senderMode: 'own_smtp' });

    const api = await admin();
    const seen: Item[] = [];
    let cursor: string | null = null;
    do {
      const query: Record<string, string | number> = { q: `-${tag}@paging`, limit: 2, from: new Date(at.getTime() - 1000).toISOString() };
      if (cursor) query.cursor = cursor;
      const page: Page = ok<Page>(await api.get('/api/v1/platform/no-reply-mail').query(query));
      expect(page.items.length).toBeLessThanOrEqual(2);
      seen.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    const expected = [...system.map((r) => `system:${r.id}`).sort().reverse(), ...business.map((r) => `business:${r.id}`).sort().reverse()];
    // Same time: system rows first, then the outbox, each by id descending (uuids compare as text of the same form).
    expect(seen.map((i) => `${i.source}:${i.id}`)).toEqual(expected);
    expect(seen.map((i) => i.id)).not.toContain(own.id);
    // Rows of both workspaces came back through the raw query, as a role that row-level security applies to.
    expect(new Set(seen.map((i) => i.companyId).filter(Boolean))).toEqual(new Set([a.companyId, b.companyId]));
    expect(Object.fromEntries(seen.map((i) => [i.recipient, i.status]))).toMatchObject({ [to(4)]: 'QUEUED', [to(5)]: 'SUPPRESSED', [to(3)]: 'SENT' });

    // Filters: status, type, workspace; the tiles count the same filters, whatever the status filter.
    const q = { q: `-${tag}@paging`, from: new Date(at.getTime() - 1000).toISOString() };
    const list = async (extra: Record<string, string>) => ok<Page>(await api.get('/api/v1/platform/no-reply-mail').query({ ...q, ...extra }));
    expect((await list({ status: 'SUPPRESSED' })).items.map((i) => i.id)).toEqual([business[2].id]);
    expect((await list({ status: 'QUEUED' })).items.map((i) => i.id)).toEqual([business[1].id]);
    expect((await list({ type: 'account' })).items.map((i) => i.id)).toEqual([system[2].id]);
    const inB = await list({ companyId: b.companyId, status: 'SENT' });
    expect(inB.items.map((i) => i.id)).toEqual([system[1].id]);
    expect(inB.byStatus).toMatchObject({ SENT: 1, QUEUED: 1, SUPPRESSED: 1 });
    expect((await api.get('/api/v1/platform/no-reply-mail').query({ cursor: 'forged' })).status).toBe(400);
    // A repeated parameter arrives as an array: a 400, not a 500 or a coerced "a,b".
    expect((await api.get('/api/v1/platform/no-reply-mail?type=security&type=account')).status).toBe(400);
    expect((await api.get('/api/v1/platform/no-reply-mail?q=a&q=b')).status).toBe(400);
    expect((await api.get('/api/v1/platform/mail-people?source=user&source=billing')).status).toBe(400);
  });

  it('lists people from accounts, billing contacts and blocks, and customers only once they received no-reply mail', async () => {
    if (!E2E_DB_ENABLED) return;
    const since = new Date();
    const api = await admin();
    const people = async (q: string) => ok<{ items: Person[] }>(await api.get('/api/v1/platform/mail-people').query({ q })).items;

    // A's customer got the quotation above; B's customer has never had mail from the platform address.
    const customerA = await prisma.customer.findUniqueOrThrow({ where: { id: a.customerId }, select: { email: true, customerName: true } });
    const customerB = await prisma.customer.findUniqueOrThrow({ where: { id: b.customerId }, select: { email: true } });
    const [listedA] = await people(customerA.email as string);
    expect(listedA).toMatchObject({ sources: ['customer'], name: customerA.customerName, tips: null, news: null });
    expect(listedA.last30Days).toBeGreaterThanOrEqual(1);
    expect(await people(customerB.email as string)).toEqual([]);

    // The owner is a user account, with their own email choices.
    const [ownerRow] = await people(a.user.email);
    expect(ownerRow.sources).toContain('user');
    expect(typeof ownerRow.tips).toBe('boolean');
    expect(typeof ownerRow.news).toBe('boolean');

    // A billing contact, and an address on the platform-wide list.
    const billing = `billing-${tag}@e2e.local`;
    await prisma.company.update({ where: { id: b.companyId }, data: { billingDetails: { email: billing } } });
    expect((await people(billing))[0]).toMatchObject({ sources: ['billing'] });
    const blocked = `blocked-${tag}@e2e.local`;
    looseAddresses.push(blocked);
    await prisma.emailSuppression.create({ data: { email: blocked, reason: 'COMPLAINT' } });
    expect((await people(blocked))[0]).toMatchObject({ sources: ['suppressed'], suppressed: { global: 'COMPLAINT', workspaces: 0 } });

    // The dunning address bounced above: it is on A's own blocked list, and nothing else.
    const dunningTo = `payables-${tag}@e2e.local`;
    expect((await people(dunningTo))[0]).toMatchObject({ sources: ['suppressed'], suppressed: { global: null, workspaces: 1 } });

    // Opening a person shows what they are and what they received; it is recorded.
    const person = ok<{ customerOf: Array<{ id: string }>; history: { items: Item[] } }>(await api.get(`/api/v1/platform/mail-people/${encodeURIComponent(customerA.email as string)}`));
    expect(person.customerOf.map((c) => c.id)).toEqual([a.companyId]);
    expect(person.history.items.some((i) => i.template === 'sales_quotation_customer')).toBe(true);
    expect(await audits('platform_mail_person_view', since)).toHaveLength(1);
    expect((await api.get('/api/v1/platform/mail-people/nobody-at-all%40nowhere.test')).status).toBe(404);
  });

  it('clears the text of document mail kept in the payload once it reaches the body age', async () => {
    if (!E2E_DB_ENABLED) return;
    const old = new Date(Date.now() - 100 * 86_400_000);
    const row = await prisma.documentEmailOutbox.create({
      data: {
        entityType: 'invoice',
        documentNumber: `RET-${tag}`,
        templateId: 'invoice_created',
        companyId: a.companyId,
        recipient: `old-${tag}@e2e.local`,
        status: DocumentEmailStatus.SENT,
        senderMode: 'relay',
        payloadJson: { kind: 'invoice', overrides: { subject: 'Old', text: 'Old', html: '<p>Old invoice</p>' } },
        createdAt: old,
      },
    });
    const day = 86_400_000;
    await purgeEmailLogs(prisma, { body: new Date(Date.now() - 90 * day), log: new Date(Date.now() - 400 * day), system: new Date(Date.now() - 180 * day) }, new Logger('e2e'));
    expect((await prisma.documentEmailOutbox.findUniqueOrThrow({ where: { id: row.id } })).payloadJson).toEqual({});
    const mail = ok<Detail>(await (await admin()).get(`/api/v1/platform/no-reply-mail/business/${row.id}`));
    expect(mail).toMatchObject({ body: null, bodyNote: { code: 'cleared' } });
  });
});
