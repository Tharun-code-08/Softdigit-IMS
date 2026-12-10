import { createSign, generateKeyPairSync, randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, DocumentEmailStatus, SubscriptionPlan, SubscriptionStatus, WorkspaceMailStatus } from '@prisma/client';
import type Redis from 'ioredis';
import request = require('supertest');
import { REDIS_CLIENT } from '../src/common/cache/redis.provider';
import { snsStringToSign, type SnsMessage } from '../src/common/mail/sns-message';
import { SnsGateService } from '../src/modules/email-senders/sns-gate.service';
import { WORKSPACE_MAIL_PAUSE, WorkspaceMailService } from '../src/modules/email-senders/workspace-mail.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const TOPIC = 'arn:aws:sns:ap-south-1:123456789012:e2e-ses-events';
const URL = '/api/v1/webhooks/ses/events';

/**
 * Mail plan slice 3 over real HTTP and the real database: Amazon posts a signed event as
 * text/plain to a public URL; the sent document changes status, the workspace's counts grow,
 * and a workspace with too many bounces is paused. Unsigned or foreign messages change nothing.
 */
describe('Amazon SES delivery events (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: Redis;
  let companyId: string;
  const created: string[] = [];
  const messageIds: string[] = [];
  const systemRows: string[] = [];
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const name = `e2e${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  jest.setTimeout(120_000);

  const sns = (over: Partial<SnsMessage>): SnsMessage => {
    const message = {
      Type: 'Notification', MessageId: `e2e-${randomUUID()}`, TopicArn: TOPIC, Message: '{}', Timestamp: new Date().toISOString(),
      SignatureVersion: '2', Signature: '', SigningCertURL: 'https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-e2e.pem', ...over,
    } as SnsMessage;
    message.Signature = createSign('RSA-SHA256').update(snsStringToSign(message), 'utf8').sign(privateKey, 'base64');
    messageIds.push(message.MessageId);
    return message;
  };
  const event = (providerMessageId: string, body: object) =>
    sns({ Message: JSON.stringify({ mail: { messageId: providerMessageId, timestamp: new Date().toISOString(), destination: ['buyer@e2e.local'], tags: { company: [companyId] } }, ...body }) });
  // Amazon SNS posts JSON with a text/plain content type.
  const post = (message: SnsMessage | string) =>
    request(app.getHttpServer()).post(URL).set('Content-Type', 'text/plain; charset=UTF-8').set('x-amz-sns-message-type', 'Notification').send(typeof message === 'string' ? message : JSON.stringify(message));
  const outbox = (providerMessageId: string, status: DocumentEmailStatus = DocumentEmailStatus.SENT) =>
    prisma.documentEmailOutbox.create({
      data: { entityType: 'SALES_QUOTATION', entityId: randomUUID(), documentNumber: `SQ-${providerMessageId.slice(-6)}`, templateId: 'sales-quotation', companyId, recipient: 'buyer@e2e.local', status, sentAt: new Date(), payloadJson: {}, providerMessageId },
    });
  const platformEvent = (providerMessageId: string, body: object) =>
    sns({ Message: JSON.stringify({ mail: { messageId: providerMessageId, timestamp: new Date().toISOString(), destination: ['person@e2e.local'], tags: { kind: ['platform'] } }, ...body }) });
  const systemMail = (providerMessageId: string) =>
    prisma.systemEmailMessage.create({ data: { kind: 'platform', recipient: 'person@e2e.local', subject: 'Welcome', status: 'SENT', sentAt: new Date(), providerMessageId } });
  const statusOf = async (id: string) => (await prisma.documentEmailOutbox.findUniqueOrThrow({ where: { id } })).status;
  const bounce = { bounceType: 'Permanent', bounceSubType: 'General', bouncedRecipients: [{ emailAddress: 'gone@e2e.local', diagnosticCode: 'smtp; 550 5.1.1 user unknown' }] };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.SES_EVENTS_TOPIC_ARN = TOPIC;
    process.env.WORKSPACE_MAIL_DOMAIN = 'mail.e2e.test';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    redis = app.get(REDIS_CLIENT);
    // Stand in for Amazon's certificate with the test key.
    app.get(SnsGateService).fetchCertificate = async () => publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const tag = randomUUID().slice(0, 8).toUpperCase();
    const company = await prisma.company.create({
      data: { companyCode: `SE-${tag}`, companyName: `Events ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 864e5) },
    });
    companyId = company.id;
    created.push(companyId);
    await prisma.workspaceMailAddress.create({ data: { name, companyId, displayName: company.companyName, forwardToEmail: 'owner@e2e.local' } });
  });

  afterAll(async () => {
    delete process.env.SES_EVENTS_TOPIC_ARN;
    delete process.env.WORKSPACE_MAIL_DOMAIN;
    if (!app) return;
    if (messageIds.length) await redis.del(...messageIds.map((id) => `sns-message:${id}`));
    await prisma.documentEmailOutbox.deleteMany({ where: { companyId: { in: created } } });
    await prisma.companyEmailSuppression.deleteMany({ where: { companyId: { in: created } } });
    await prisma.systemEmailMessage.deleteMany({ where: { id: { in: systemRows } } });
    await prisma.emailSuppression.deleteMany({ where: { email: 'gone@e2e.local' } });
    await prisma.workspaceMailStats.deleteMany({ where: { companyId: { in: created } } });
    await prisma.workspaceMailAddress.deleteMany({ where: { companyId: { in: created } } });
    await prisma.platformNotification.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await app.close();
  });

  it('marks a sent document delivered and counts it for the workspace', async () => {
    if (!E2E_DB_ENABLED) return;
    const row = await outbox(`ses-${randomUUID()}`);
    const res = await post(event(row.providerMessageId!, { eventType: 'Delivery', delivery: { recipients: ['buyer@e2e.local'] } }));
    expect(res.status).toBe(200);
    expect(await statusOf(row.id)).toBe(DocumentEmailStatus.DELIVERED);
    expect(await app.get(WorkspaceMailService).recentStats(companyId)).toMatchObject({ delivered: 1, bounced: 0 });
  });

  it('acts on a redelivered message once', async () => {
    if (!E2E_DB_ENABLED) return;
    const row = await outbox(`ses-${randomUUID()}`);
    const message = event(row.providerMessageId!, { eventType: 'Delivery', delivery: { recipients: ['buyer@e2e.local'] } });
    await post(message).expect(200);
    await post(message).expect(200);
    expect(await app.get(WorkspaceMailService).recentStats(companyId)).toMatchObject({ delivered: 2 });
  });

  it('changes nothing for a forged message, another topic, or a body that is not from SNS', async () => {
    if (!E2E_DB_ENABLED) return;
    const row = await outbox(`ses-${randomUUID()}`);
    const forged = { ...event(row.providerMessageId!, { eventType: 'Bounce', bounce }), Signature: 'AAAA' };
    expect((await post(forged)).status).toBe(401);
    const foreign = sns({ TopicArn: 'arn:aws:sns:ap-south-1:999999999999:someone-elses', Message: JSON.stringify({ eventType: 'Bounce', bounce, mail: { messageId: row.providerMessageId } }) });
    expect((await post(foreign)).status).toBe(403);
    expect((await post('hello')).status).toBe(401);
    expect((await request(app.getHttpServer()).post(URL).send({ Type: 'Notification' })).status).toBe(401);
    expect(await statusOf(row.id)).toBe(DocumentEmailStatus.SENT);
    expect(await app.get(WorkspaceMailService).recentStats(companyId)).toMatchObject({ bounced: 0 });
  });

  it('marks a bounce with the reason', async () => {
    if (!E2E_DB_ENABLED) return;
    const row = await outbox(`ses-${randomUUID()}`);
    await post(event(row.providerMessageId!, { eventType: 'Bounce', bounce })).expect(200);
    const after = await prisma.documentEmailOutbox.findUniqueOrThrow({ where: { id: row.id } });
    expect(after).toMatchObject({ status: DocumentEmailStatus.BOUNCED, lastError: 'Not delivered: smtp; 550 5.1.1 user unknown' });
    // One bounce in a handful of emails does not pause anyone.
    expect((await prisma.workspaceMailAddress.findFirstOrThrow({ where: { companyId } })).status).toBe(WorkspaceMailStatus.ACTIVE);
  });

  it("puts an address a workspace's mail bounced to on that workspace's own blocked list, and no other's", async () => {
    if (!E2E_DB_ENABLED) return;
    const address = `nobody-${randomUUID().slice(0, 6)}@e2e.local`;
    const row = await outbox(`ses-${randomUUID()}`);
    const permanent = { ...bounce, bouncedRecipients: [{ emailAddress: address.toUpperCase(), diagnosticCode: 'smtp; 550 5.1.1 user unknown' }] };
    await post(event(row.providerMessageId!, { eventType: 'Bounce', bounce: permanent })).expect(200);
    expect(await prisma.companyEmailSuppression.findMany({ where: { email: address } })).toEqual([
      expect.objectContaining({ companyId, reason: 'BOUNCE', detail: 'smtp; 550 5.1.1 user unknown', providerMessageId: row.providerMessageId }),
    ]);
    // A full mailbox is not an address that does not exist.
    const full = `full-${randomUUID().slice(0, 6)}@e2e.local`;
    await post(event(`ses-${randomUUID()}`, { eventType: 'Bounce', bounce: { bounceType: 'Transient', bounceSubType: 'MailboxFull', bouncedRecipients: [{ emailAddress: full }] } })).expect(200);
    expect(await prisma.companyEmailSuppression.count({ where: { email: full } })).toBe(0);
    // A spam report replaces the bounce, and the platform's own list stays untouched.
    await post(event(`ses-${randomUUID()}`, { eventType: 'Complaint', complaint: { complainedRecipients: [{ emailAddress: address }], complaintFeedbackType: 'abuse' } })).expect(200);
    expect(await prisma.companyEmailSuppression.findMany({ where: { email: address } })).toEqual([expect.objectContaining({ companyId, reason: 'COMPLAINT' })]);
    expect(await prisma.emailSuppression.count({ where: { email: address } })).toBe(0);
  });

  it("keeps a block someone added by hand, and does not let a later bounce overwrite it", async () => {
    if (!E2E_DB_ENABLED) return;
    const address = `manual-${randomUUID().slice(0, 6)}@e2e.local`;
    await prisma.companyEmailSuppression.create({ data: { companyId, email: address, reason: 'MANUAL', detail: 'asked us to stop' } });
    await post(event(`ses-${randomUUID()}`, { eventType: 'Bounce', bounce: { ...bounce, bouncedRecipients: [{ emailAddress: address }] } })).expect(200);
    expect(await prisma.companyEmailSuppression.findMany({ where: { email: address } })).toEqual([expect.objectContaining({ reason: 'MANUAL', detail: 'asked us to stop' })]);
  });

  it("updates the system email log for the platform's own mail", async () => {
    if (!E2E_DB_ENABLED) return;
    const delivered = await systemMail(`ses-${randomUUID()}`);
    const bounced = await systemMail(`ses-${randomUUID()}`);
    const complained = await systemMail(`ses-${randomUUID()}`);
    systemRows.push(delivered.id, bounced.id, complained.id);
    await post(platformEvent(delivered.providerMessageId!, { eventType: 'Delivery', delivery: { recipients: ['person@e2e.local'] } })).expect(200);
    await post(platformEvent(bounced.providerMessageId!, { eventType: 'Bounce', bounce })).expect(200);
    await post(platformEvent(complained.providerMessageId!, { eventType: 'Complaint', complaint: { complainedRecipients: [{ emailAddress: 'person@e2e.local' }] } })).expect(200);
    const read = (id: string) => prisma.systemEmailMessage.findUniqueOrThrow({ where: { id } });
    expect(await read(delivered.id)).toMatchObject({ status: 'DELIVERED', deliveredAt: expect.any(Date) });
    expect(await read(bounced.id)).toMatchObject({ status: 'BOUNCED', lastError: 'Not delivered: smtp; 550 5.1.1 user unknown' });
    expect(await read(complained.id)).toMatchObject({ status: 'COMPLAINED' });
    // Platform mail bounces go on the platform's list, not a workspace's.
    expect(await prisma.emailSuppression.count({ where: { email: 'gone@e2e.local' } })).toBe(1);
  });

  const workspaceMailService = () => app.get(WorkspaceMailService);

  it('pauses the workspace once its bounces pass the limit, and tells the platform admin', async () => {
    if (!E2E_DB_ENABLED) return;
    for (let i = 1; i < WORKSPACE_MAIL_PAUSE.bounce.min; i += 1) {
      await post(event(`ses-${randomUUID()}`, { eventType: 'Bounce', bounce })).expect(200);
    }
    const address = await prisma.workspaceMailAddress.findFirstOrThrow({ where: { companyId } });
    expect(address.status).toBe(WorkspaceMailStatus.SUSPENDED);
    expect(address.suspendedReason).toMatch(/addresses that do not exist \(5 of \d+ in the last 7 days\)/);
    expect(await prisma.platformNotification.count({ where: { companyId, notificationKey: 'workspace_mail_paused' } })).toBe(1);
    // Paused: the address no longer resolves as a sender.
    const lookup = await app.get(WorkspaceMailService).resolveSender(companyId);
    expect(lookup).toEqual({ blocked: expect.stringMatching(/paused/), blockedKind: 'paused' });
    // The platform address its documents fall back to is paused with it, so the problem is not hidden by sending from there.
    expect(await workspaceMailService().resolveRelay(companyId)).toEqual({ blockedKind: 'paused', blocked: expect.stringMatching(/paused/) });
  });

  it('resuming lets it send again with fresh counts', async () => {
    if (!E2E_DB_ENABLED) return;
    const workspaceMail = app.get(WorkspaceMailService);
    await expect(workspaceMail.resume(companyId)).resolves.toBe(true);
    expect((await workspaceMail.resolveRelay(companyId)).sender).toMatchObject({ mode: 'platform_relay', companyId });
    expect(await workspaceMail.recentStats(companyId)).toEqual({ sent: 0, delivered: 0, bounced: 0, complained: 0 });
    expect((await workspaceMail.resolveSender(companyId))?.sender?.fromEmail).toBe(`${name}@mail.e2e.test`);
  });

  it('marks a spam complaint', async () => {
    if (!E2E_DB_ENABLED) return;
    const row = await outbox(`ses-${randomUUID()}`, DocumentEmailStatus.DELIVERED);
    await post(event(row.providerMessageId!, { eventType: 'Complaint', complaint: { complainedRecipients: [{ emailAddress: 'buyer@e2e.local' }] } })).expect(200);
    expect(await statusOf(row.id)).toBe(DocumentEmailStatus.COMPLAINED);
  });
});
