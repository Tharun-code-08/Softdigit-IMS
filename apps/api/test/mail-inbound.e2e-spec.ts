import { createSign, generateKeyPairSync, randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, DocumentEmailStatus, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import type Redis from 'ioredis';
import MailComposer = require('nodemailer/lib/mail-composer');
import request = require('supertest');
import { REDIS_CLIENT } from '../src/common/cache/redis.provider';
import { MailService } from '../src/common/mail/mail.service';
import { snsStringToSign, type SnsMessage } from '../src/common/mail/sns-message';
import { StorageService } from '../src/common/storage/storage.service';
import { SnsGateService } from '../src/modules/email-senders/sns-gate.service';
import { WorkspaceMailService, workspaceMailDay } from '../src/modules/email-senders/workspace-mail.service';
import { MailInboundStore } from '../src/modules/mail-inbox/mail-inbound-store';
import { MailInboundService, type InboundMailJob } from '../src/modules/mail-inbox/mail-inbound.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const TOPIC = 'arn:aws:sns:ap-south-1:123456789012:e2e-ses-inbound';
const BUCKET = 'e2e-inbound-mail';
const DOMAIN = 'mail.e2e.test';
const URL = '/api/v1/webhooks/ses/inbound';

type Company = { id: string; name: string; email: string; owner: string };

/**
 * Mail plan slice 4 against the real database: a customer's reply arrives at a workspace's
 * address, is kept as a conversation linked to the document it answers, its attachments are
 * kept (never ones that run), and a copy goes to the owner's own inbox. Nothing is kept for
 * spam, an unknown address or another workspace.
 */
describe('Received mail (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: Redis;
  let inbound: MailInboundService;
  let a: Company;
  let b: Company;
  let sentId: string;
  let sendMail: jest.SpyInstance;
  const created: string[] = [];
  const snsIds: string[] = [];
  const raws = new Map<string, Buffer>();
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const sentProviderId = `0109e2e-${randomUUID()}-000000`;
  jest.setTimeout(120_000);

  const compose = (options: ConstructorParameters<typeof MailComposer>[0]) => new MailComposer(options).compile().build();
  /** Puts a message "in the bucket" and returns the job Amazon's announcement would lead to. */
  const arrive = async (mail: ConstructorParameters<typeof MailComposer>[0], over: Partial<InboundMailJob> = {}): Promise<InboundMailJob> => {
    const providerMessageId = `ses-in-${randomUUID()}`;
    const key = `inbound/${providerMessageId}`;
    raws.set(key, await compose(mail));
    return {
      providerMessageId, receivedAt: new Date().toISOString(), recipients: [a.email], bucket: BUCKET, key,
      verdicts: { spam: 'PASS', virus: 'PASS', spf: 'PASS', dkim: 'PASS', dmarc: 'PASS' }, ...over,
    };
  };
  const messageOf = (job: InboundMailJob, companyId = a.id) =>
    prisma.mailMessage.findUnique({ where: { companyId_providerMessageId: { companyId, providerMessageId: job.providerMessageId } }, include: { thread: true, attachments: true } });
  const signed = (job: InboundMailJob): SnsMessage => {
    const message = {
      Type: 'Notification', MessageId: `e2e-${randomUUID()}`, TopicArn: TOPIC, Timestamp: new Date().toISOString(), SignatureVersion: '2', Signature: '',
      SigningCertURL: 'https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-e2e.pem',
      Message: JSON.stringify({
        notificationType: 'Received',
        mail: { messageId: job.providerMessageId, timestamp: job.receivedAt },
        receipt: {
          recipients: job.recipients, spamVerdict: { status: 'PASS' }, virusVerdict: { status: 'PASS' }, spfVerdict: { status: 'PASS' }, dkimVerdict: { status: 'PASS' },
          dmarcVerdict: { status: 'PASS' }, action: { type: 'S3', bucketName: job.bucket, objectKey: job.key },
        },
      }),
    } as SnsMessage;
    message.Signature = createSign('RSA-SHA256').update(snsStringToSign(message), 'utf8').sign(privateKey, 'base64');
    snsIds.push(message.MessageId);
    return message;
  };
  const post = (message: SnsMessage | string) =>
    request(app.getHttpServer()).post(URL).set('Content-Type', 'text/plain; charset=UTF-8').send(typeof message === 'string' ? message : JSON.stringify(message));

  const createCompany = async (): Promise<Company> => {
    const tag = randomUUID().slice(0, 8).toUpperCase();
    const company = await prisma.company.create({
      data: { companyCode: `MI-${tag}`, companyName: `Inbox ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 864e5) },
    });
    created.push(company.id);
    const name = `e2e${randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const owner = `owner-${tag.toLowerCase()}@e2e.local`;
    await prisma.workspaceMailAddress.create({ data: { name, companyId: company.id, displayName: company.companyName, forwardToEmail: owner } });
    return { id: company.id, name, email: `${name}@${DOMAIN}`, owner };
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.SES_INBOUND_TOPIC_ARN = TOPIC;
    process.env.MAIL_INBOUND_BUCKET = BUCKET;
    process.env.WORKSPACE_MAIL_DOMAIN = DOMAIN;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    redis = app.get(REDIS_CLIENT);
    inbound = app.get(MailInboundService);
    // Stand in for Amazon: its certificate, and the bucket the messages are read from.
    app.get(SnsGateService).fetchCertificate = async () => publicKey.export({ type: 'spki', format: 'pem' }).toString();
    app.get(MailInboundStore).fetch = async (bucket, key) => {
      const raw = bucket === BUCKET ? raws.get(key) : undefined;
      if (!raw) throw new Error(`no such object: ${bucket}/${key}`);
      return raw;
    };
    sendMail = jest.spyOn(app.get(MailService), 'sendMail');
    a = await createCompany();
    b = await createCompany();
    const sent = await prisma.documentEmailOutbox.create({
      data: {
        entityType: 'SALES_QUOTATION', entityId: randomUUID(), documentNumber: 'SQ-E2E-0007', templateId: 'sales-quotation', companyId: a.id, recipient: 'buyer@acme.example',
        status: DocumentEmailStatus.DELIVERED, sentAt: new Date(), payloadJson: {}, providerMessageId: sentProviderId,
      },
    });
    sentId = sent.id;
  });

  afterAll(async () => {
    for (const key of ['SES_INBOUND_TOPIC_ARN', 'MAIL_INBOUND_BUCKET', 'WORKSPACE_MAIL_DOMAIN']) delete process.env[key];
    if (!app) return;
    sendMail?.mockRestore();
    const keys = [...snsIds.map((id) => `sns-message:${id}`), ...created.map((id) => `workspace-mail:received:${id}:${workspaceMailDay()}`)];
    if (keys.length) await redis.del(...keys);
    await prisma.documentEmailOutbox.deleteMany({ where: { companyId: { in: created } } });
    await prisma.workspaceMailAddress.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await app.close();
  });

  it('with receiving set up, replies to a sent document come to the workspace address', async () => {
    if (!E2E_DB_ENABLED) return;
    const lookup = await app.get(WorkspaceMailService).resolveSender(a.id);
    expect(lookup?.sender).toMatchObject({ fromEmail: a.email, replyTo: a.email });
  });

  it('keeps a reply as a conversation about the document it answers, and sends the owner a copy', async () => {
    if (!E2E_DB_ENABLED) return;
    const job = await arrive({
      from: '"Priya Buyer" <buyer@acme.example>', to: a.email, subject: 'Re: Quotation SQ-E2E-0007', messageId: `<reply-1-${randomUUID()}@acme.example>`,
      inReplyTo: `<${sentProviderId}@ap-south-1.amazonses.com>`, references: `<${sentProviderId}@ap-south-1.amazonses.com>`,
      text: 'Thanks. Can you do 5% off for 200 units?', html: '<p>Thanks. Can you do <b>5% off</b> for 200 units?</p>',
    });
    sendMail.mockClear();
    await expect(inbound.ingest(job)).resolves.toEqual({ stored: 1 });

    const message = await messageOf(job);
    expect(message).toMatchObject({
      direction: 'INBOUND', fromEmail: 'buyer@acme.example', fromName: 'Priya Buyer', toEmails: [a.email], subject: 'Re: Quotation SQ-E2E-0007',
      textBody: expect.stringContaining('5% off'), htmlBody: expect.stringContaining('<b>5% off</b>'), rawObjectKey: job.key, autoSubmitted: false, readAt: null,
    });
    expect(message!.thread).toMatchObject({
      companyId: a.id, outboxId: sentId, entityType: 'SALES_QUOTATION', documentNumber: 'SQ-E2E-0007', counterpartyEmail: 'buyer@acme.example', counterpartyName: 'Priya Buyer',
      subject: 'Quotation SQ-E2E-0007', messageCount: 1, unreadCount: 1,
    });
    expect(message!.forwardedAt).not.toBeNull();
    // The copy comes from the workspace's own address and a reply to it goes to the customer.
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0][0]).toMatchObject({
      to: a.owner, fromEmail: a.email, replyTo: 'buyer@acme.example', subject: 'Re: Quotation SQ-E2E-0007', fromName: 'Priya Buyer via SoftdigitIMS', platformBcc: false,
      text: expect.stringContaining('wrote to'), headers: expect.objectContaining({ 'Auto-Submitted': 'auto-forwarded' }),
    });
    // The customer's own HTML is not passed on; the copy shows their words as plain text.
    expect(sendMail.mock.calls[0][0].html).not.toContain('<b>5% off</b>');
    expect(sendMail.mock.calls[0][0].html).toContain('5% off');
    expect(sendMail.mock.calls[0][0].text).toContain('about SQ-E2E-0007');
  });

  it('puts a later reply in the same conversation', async () => {
    if (!E2E_DB_ENABLED) return;
    const first = await prisma.mailMessage.findFirstOrThrow({ where: { companyId: a.id, thread: { outboxId: sentId } } });
    const job = await arrive({
      from: 'buyer@acme.example', to: a.email, subject: 'RE: Quotation SQ-E2E-0007', messageId: `<reply-2-${randomUUID()}@acme.example>`,
      inReplyTo: first.messageIdHeader!, references: [`<${sentProviderId}@ap-south-1.amazonses.com>`, first.messageIdHeader!], text: 'Also, when can you deliver?',
    });
    await expect(inbound.ingest(job)).resolves.toEqual({ stored: 1 });
    const message = await messageOf(job);
    expect(message!.threadId).toBe(first.threadId);
    expect(message!.thread).toMatchObject({ messageCount: 2, unreadCount: 2 });
  });

  it('keeps a message read once however often it is announced', async () => {
    if (!E2E_DB_ENABLED) return;
    const job = await arrive({ from: 'buyer@acme.example', to: a.email, subject: 'Delivery address', text: 'Ship to our Chennai warehouse.' });
    await expect(inbound.ingest(job)).resolves.toEqual({ stored: 1 });
    sendMail.mockClear();
    await expect(inbound.ingest(job)).resolves.toEqual({ stored: 0 });
    expect(await prisma.mailMessage.count({ where: { companyId: a.id, providerMessageId: job.providerMessageId } })).toBe(1);
    expect((await messageOf(job))!.thread.messageCount).toBe(1);
    // The owner already has their copy.
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('starts a conversation for new mail, and joins a recent one with the same sender and subject', async () => {
    if (!E2E_DB_ENABLED) return;
    const first = await arrive({ from: 'new.lead@globex.example', to: a.email, subject: 'Price list request', text: 'Please send your price list.' });
    const second = await arrive({ from: 'new.lead@globex.example', to: a.email, subject: 'Re: price list REQUEST', text: 'Any update?' });
    const other = await arrive({ from: 'someone.else@globex.example', to: a.email, subject: 'Price list request', text: 'Me too.' });
    for (const job of [first, second, other]) await inbound.ingest(job);
    const [m1, m2, m3] = await Promise.all([messageOf(first), messageOf(second), messageOf(other)]);
    expect(m1!.thread).toMatchObject({ outboxId: null, documentNumber: null, subject: 'Price list request', counterpartyEmail: 'new.lead@globex.example' });
    expect(m2!.threadId).toBe(m1!.threadId);
    expect(m3!.threadId).not.toBe(m1!.threadId);
  });

  it('keeps documents attached to a message, and never a file that runs', async () => {
    if (!E2E_DB_ENABLED) return;
    const pdf = Buffer.from('%PDF-1.4 e2e purchase order');
    const job = await arrive({
      from: 'buyer@acme.example', to: a.email, subject: 'Our purchase order', text: 'PO attached.',
      attachments: [
        { filename: 'PO-1042.pdf', content: pdf, contentType: 'application/pdf' },
        { filename: 'invoice.pdf.exe', content: Buffer.from('MZ not really'), contentType: 'application/pdf' },
        { filename: '../../escape.txt', content: Buffer.from('hello'), contentType: 'text/plain' },
      ],
    });
    sendMail.mockClear();
    await expect(inbound.ingest(job)).resolves.toEqual({ stored: 1 });
    const message = await messageOf(job);
    expect(message).toMatchObject({ attachmentCount: 2, skippedAttachments: 1 });
    expect(message!.attachments.map((file) => file.filename).sort()).toEqual(['PO-1042.pdf', '_.._escape.txt']);
    const kept = message!.attachments.find((file) => file.filename === 'PO-1042.pdf')!;
    expect(kept).toMatchObject({ contentType: 'application/pdf', sizeBytes: pdf.length, companyId: a.id });
    expect(kept.storageKey.startsWith(`tenant-${a.id}/mail/${message!.id}/`)).toBe(true);
    expect((await app.get(StorageService).readBuffer(kept.storageKey)).equals(pdf)).toBe(true);
    // The owner's copy carries what was kept, and not the file that was refused.
    expect(sendMail.mock.calls[0][0].attachments.map((file: { filename: string }) => file.filename).sort()).toEqual(['PO-1042.pdf', '_.._escape.txt']);
  });

  it('keeps nothing for spam, a virus, or an address nobody holds', async () => {
    if (!E2E_DB_ENABLED) return;
    const before = await prisma.mailMessage.count({ where: { companyId: { in: created } } });
    const mail = { from: 'spammer@bad.example', to: a.email, subject: 'You won', text: 'Click here.' };
    await expect(inbound.ingest(await arrive(mail, { verdicts: { spam: 'FAIL', virus: 'PASS' } }))).resolves.toEqual({ stored: 0, discarded: 'spam' });
    await expect(inbound.ingest(await arrive(mail, { verdicts: { spam: 'PASS', virus: 'FAIL' } }))).resolves.toEqual({ stored: 0, discarded: 'virus' });
    await expect(inbound.ingest(await arrive(mail, { recipients: [`nobody-${randomUUID().slice(0, 6)}@${DOMAIN}`] }))).resolves.toEqual({ stored: 0, discarded: 'no such address' });
    await expect(inbound.ingest(await arrive(mail, { recipients: ['ceo@softdigitconsulting.com'] }))).resolves.toEqual({ stored: 0, discarded: 'no such address' });
    expect(await prisma.mailMessage.count({ where: { companyId: { in: created } } })).toBe(before);
  });

  it('gives each addressed workspace its own copy, which the other cannot see', async () => {
    if (!E2E_DB_ENABLED) return;
    const job = await arrive({ from: 'buyer@acme.example', to: [a.email, b.email], subject: 'To both of you', text: 'Hello both.' }, { recipients: [a.email, b.email] });
    await expect(inbound.ingest(job)).resolves.toEqual({ stored: 2 });
    const [forA, forB] = await Promise.all([messageOf(job, a.id), messageOf(job, b.id)]);
    expect(forA!.threadId).not.toBe(forB!.threadId);
    expect(forA!.thread.companyId).toBe(a.id);
    expect(forB!.thread.companyId).toBe(b.id);
    // Mail addressed only to A never reaches B.
    expect(await prisma.mailMessage.count({ where: { companyId: b.id } })).toBe(1);
  });

  it('marks an automatic reply as one, and still keeps it', async () => {
    if (!E2E_DB_ENABLED) return;
    const job = await arrive({ from: 'buyer@acme.example', to: a.email, subject: 'Out of office', text: 'Back on Monday.', headers: { 'Auto-Submitted': 'auto-replied' } });
    await inbound.ingest(job);
    expect((await messageOf(job))!.autoSubmitted).toBe(true);
  });

  it('does not send the owner a copy of their own mail, or of a copy that came back', async () => {
    if (!E2E_DB_ENABLED) return;
    sendMail.mockClear();
    await inbound.ingest(await arrive({ from: a.owner, to: a.email, subject: 'Testing my address', text: 'Does this work?' }));
    await inbound.ingest(await arrive({ from: 'buyer@acme.example', to: a.email, subject: 'Looped', text: 'x', headers: { 'X-Softdigit-Forwarded': '1' } }));
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('over real HTTP: a signed announcement is queued and the message is kept; a forged one is refused', async () => {
    if (!E2E_DB_ENABLED) return;
    const job = await arrive({ from: 'buyer@acme.example', to: a.email, subject: 'Via the webhook', text: 'Arrived through SNS.' });
    const forged = { ...signed(job), Signature: 'AAAA' };
    expect((await post(forged)).status).toBe(401);
    expect((await post('hello')).status).toBe(401);
    expect(await messageOf(job)).toBeNull();

    const res = await post(signed(job));
    expect(res.status).toBe(200);
    expect(res.body?.data ?? res.body).toMatchObject({ ok: true, handled: 'queued' });
    // The background job reads it shortly after.
    let kept = await messageOf(job);
    for (let i = 0; i < 60 && !kept; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      kept = await messageOf(job);
    }
    expect(kept).toMatchObject({ fromEmail: 'buyer@acme.example', subject: 'Via the webhook' });
  });
});
