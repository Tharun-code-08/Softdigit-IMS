import { createSign, generateKeyPairSync } from 'crypto';
import { ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { snsStringToSign, type SnsMessage } from '../../common/mail/sns-message';
import { SesEventsService } from './ses-events.service';
import { SnsGateService } from './sns-gate.service';

/**
 * Mail plan slice 3: Amazon SES delivery events arrive through SNS at a public webhook. Only a
 * signed message for our topic is acted on; it updates the sent document, counts per
 * workspace, and pauses a workspace with too many bounces or spam complaints.
 */
const TOPIC = 'arn:aws:sns:ap-south-1:123456789012:ses-events';
const COMPANY = '11111111-2222-4333-8444-555555555555';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const certificate = publicKey.export({ type: 'spki', format: 'pem' }).toString();
let counter = 0;

function sns(over: Partial<SnsMessage> = {}): SnsMessage {
  const message = {
    Type: 'Notification', MessageId: `sns-${++counter}`, TopicArn: TOPIC, Message: '{}', Timestamp: '2027-02-06T10:00:00.000Z',
    SignatureVersion: '2', Signature: '', SigningCertURL: 'https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-abc.pem', ...over,
  } as SnsMessage;
  message.Signature = createSign('RSA-SHA256').update(snsStringToSign(message), 'utf8').sign(privateKey, 'base64');
  return message;
}
const event = (body: object, tagged = true) =>
  sns({ Message: JSON.stringify({ mail: { messageId: 'ses-msg-0001', timestamp: '2027-02-06T10:00:00.000Z', destination: ['buyer@acme.test'], tags: tagged ? { company: [COMPANY] } : {} }, ...body }) });

function setup(opts: { topic?: string; paused?: string | null; redis?: boolean; listed?: string | null } = {}) {
  const prisma = {
    documentEmailOutbox: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    systemEmailMessage: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    // The workspace's own blocked list; `listed` is the reason an address is already on it.
    companyEmailSuppression: {
      findUnique: jest.fn().mockResolvedValue(opts.listed ? { reason: opts.listed } : null),
      upsert: jest.fn().mockResolvedValue({}),
    },
    company: { findUnique: jest.fn().mockResolvedValue({ companyName: 'Ramraj Cotton' }) },
    emailSuppression: { upsert: jest.fn().mockResolvedValue({}) },
    user: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    marketingCampaignRecipient: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  const workspaceMail = { addStats: jest.fn().mockResolvedValue(undefined), pauseIfUnhealthy: jest.fn().mockResolvedValue(opts.paused ?? null) };
  const notifications = { dispatch: jest.fn().mockResolvedValue({ notificationId: 'n1' }) };
  const moduleRef = { get: jest.fn().mockReturnValue(notifications) };
  const seen = new Set<string>();
  const redis = opts.redis === false ? null : { set: jest.fn(async (key: string) => (seen.has(key) ? null : (seen.add(key), 'OK'))) };
  const config = { get: (key: string) => (key === 'SES_EVENTS_TOPIC_ARN' ? (opts.topic ?? TOPIC) : undefined) };
  const gate = new SnsGateService(redis as never);
  gate.fetchCertificate = jest.fn(async () => certificate);
  gate.confirmSubscription = jest.fn(async () => undefined);
  const svc = new SesEventsService(prisma as never, config as never, workspaceMail as never, moduleRef as never, gate);
  return { svc, gate, prisma, workspaceMail, notifications, redis };
}

const savedTopic = process.env.SES_EVENTS_TOPIC_ARN;
beforeAll(() => { delete process.env.SES_EVENTS_TOPIC_ARN; });
afterAll(() => { if (savedTopic === undefined) delete process.env.SES_EVENTS_TOPIC_ARN; else process.env.SES_EVENTS_TOPIC_ARN = savedTopic; });

describe('who is believed', () => {
  it('is off until a topic is configured', async () => {
    await expect(setup({ topic: '' }).svc.handle(JSON.stringify(sns()))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses another topic before fetching anything', async () => {
    const { svc, gate, prisma } = setup();
    await expect(svc.handle(JSON.stringify(sns({ TopicArn: 'arn:aws:sns:ap-south-1:999999999999:someone-elses' })))).rejects.toBeInstanceOf(ForbiddenException);
    expect(gate.fetchCertificate).not.toHaveBeenCalled();
    expect(prisma.documentEmailOutbox.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a forged or altered message, and a body that is not an SNS message', async () => {
    const { svc, prisma } = setup();
    const forged = { ...event({ eventType: 'Bounce', bounce: { bounceType: 'Permanent' } }), Signature: 'AAAA' };
    await expect(svc.handle(JSON.stringify(forged))).rejects.toBeInstanceOf(UnauthorizedException);
    const altered = { ...event({ eventType: 'Delivery' }), Message: JSON.stringify({ eventType: 'Complaint', mail: { messageId: 'ses-msg-0001' } }) };
    await expect(svc.handle(JSON.stringify(altered))).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(svc.handle('hello')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.documentEmailOutbox.updateMany).not.toHaveBeenCalled();
  });

  it('confirms the subscription of our own topic, only through an Amazon link', async () => {
    const { svc, gate } = setup();
    const link = 'https://sns.ap-south-1.amazonaws.com/?Action=ConfirmSubscription&Token=tok';
    await expect(svc.handle(JSON.stringify(sns({ Type: 'SubscriptionConfirmation', SubscribeURL: link, Token: 'tok' })))).resolves.toEqual({ ok: true, handled: 'subscription-confirmed' });
    expect(gate.confirmSubscription).toHaveBeenCalledWith(link);
    const elsewhere = sns({ Type: 'SubscriptionConfirmation', SubscribeURL: 'https://evil.test/confirm', Token: 'tok' });
    await expect(svc.handle(JSON.stringify(elsewhere))).rejects.toBeInstanceOf(ForbiddenException);
    expect(gate.confirmSubscription).toHaveBeenCalledTimes(1);
  });

  it('acts on a redelivered message once', async () => {
    const { svc, workspaceMail } = setup();
    const message = JSON.stringify(event({ eventType: 'Send' }));
    await expect(svc.handle(message)).resolves.toEqual({ ok: true, handled: 'send' });
    await expect(svc.handle(message)).resolves.toEqual({ ok: true, handled: 'duplicate' });
    expect(workspaceMail.addStats).toHaveBeenCalledTimes(1);
  });
});

describe('what an event does', () => {
  it('marks the document delivered and counts it for the workspace', async () => {
    const { svc, prisma, workspaceMail } = setup();
    await expect(svc.handle(JSON.stringify(event({ eventType: 'Delivery', delivery: { recipients: ['buyer@acme.test'] } })))).resolves.toEqual({ ok: true, handled: 'delivery' });
    expect(prisma.documentEmailOutbox.updateMany).toHaveBeenCalledWith({
      where: { providerMessageId: 'ses-msg-0001', status: 'SENT' },
      data: { status: 'DELIVERED', deliveredAt: expect.any(Date) },
    });
    expect(workspaceMail.addStats).toHaveBeenCalledWith(COMPANY, '2027-02-06', { delivered: 1 });
  });

  it('marks a bounce with the reason, counts an address that does not exist, and checks the pause rule', async () => {
    const { svc, prisma, workspaceMail } = setup();
    const bounce = { bounceType: 'Permanent', bounceSubType: 'General', bouncedRecipients: [{ emailAddress: 'gone@acme.test', diagnosticCode: 'smtp; 550 5.1.1 user unknown' }] };
    await svc.handle(JSON.stringify(event({ eventType: 'Bounce', bounce })));
    expect(prisma.documentEmailOutbox.updateMany).toHaveBeenCalledWith({
      where: { providerMessageId: 'ses-msg-0001', status: { in: ['SENT', 'DELIVERED'] } },
      data: { status: 'BOUNCED', lastError: 'Not delivered: smtp; 550 5.1.1 user unknown' },
    });
    expect(workspaceMail.addStats).toHaveBeenCalledWith(COMPANY, '2027-02-06', { bounced: 1 });
    expect(workspaceMail.pauseIfUnhealthy).toHaveBeenCalledWith(COMPANY);
    // The system log is updated by the same provider id, and the workspace's own list gets the address.
    expect(prisma.systemEmailMessage.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ providerMessageId: 'ses-msg-0001' }),
      data: expect.objectContaining({ status: 'BOUNCED', failureCode: 'PROVIDER_REJECTED' }),
    }));
    expect(prisma.companyEmailSuppression.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { companyId_email: { companyId: COMPANY, email: 'gone@acme.test' } },
      create: expect.objectContaining({ companyId: COMPANY, reason: 'BOUNCE', providerMessageId: 'ses-msg-0001' }),
    }));
  });

  it('keeps an address the workspace blocked itself, and never lets a bounce replace a complaint', async () => {
    const bounce = { bounceType: 'Permanent', bounceSubType: 'General', bouncedRecipients: [{ emailAddress: 'gone@acme.test' }] };
    for (const listed of ['MANUAL', 'COMPLAINT']) {
      const { svc, prisma } = setup({ listed });
      await svc.handle(JSON.stringify(event({ eventType: 'Bounce', bounce })));
      expect(prisma.companyEmailSuppression.upsert).not.toHaveBeenCalled();
    }
  });

  it('does not hold a full mailbox, or an address the provider already refuses, against the workspace', async () => {
    for (const bounce of [
      { bounceType: 'Transient', bounceSubType: 'MailboxFull', bouncedRecipients: [{ emailAddress: 'full@acme.test' }] },
      { bounceType: 'Permanent', bounceSubType: 'OnAccountSuppressionList', bouncedRecipients: [{ emailAddress: 'gone@acme.test' }] },
    ]) {
      const { svc, prisma, workspaceMail } = setup();
      await svc.handle(JSON.stringify(event({ eventType: 'Bounce', bounce })));
      expect(prisma.documentEmailOutbox.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'BOUNCED', lastError: `Not delivered: ${bounce.bounceSubType}` });
      expect(workspaceMail.addStats).not.toHaveBeenCalled();
      expect(workspaceMail.pauseIfUnhealthy).not.toHaveBeenCalled();
      expect(prisma.companyEmailSuppression.upsert).not.toHaveBeenCalled();
    }
  });

  it('marks a spam complaint and counts it', async () => {
    const { svc, prisma, workspaceMail } = setup();
    await svc.handle(JSON.stringify(event({ notificationType: 'Complaint', complaint: { complainedRecipients: [{ emailAddress: 'buyer@acme.test' }] } })));
    expect(prisma.documentEmailOutbox.updateMany.mock.calls[0][0].data).toEqual({ status: 'COMPLAINED', lastError: 'The recipient marked this email as spam.' });
    expect(workspaceMail.addStats).toHaveBeenCalledWith(COMPANY, '2027-02-06', { complained: 1 });
    expect(workspaceMail.pauseIfUnhealthy).toHaveBeenCalledWith(COMPANY);
    expect(prisma.systemEmailMessage.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'COMPLAINED' });
    expect(prisma.companyEmailSuppression.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ companyId: COMPANY, email: 'buyer@acme.test', reason: 'COMPLAINT' }),
    }));
  });

  it('counts every recipient of a sent message, on the Indian calendar day', async () => {
    const { svc, workspaceMail } = setup();
    const message = sns({ Message: JSON.stringify({ eventType: 'Send', mail: { messageId: 'ses-msg-0002', timestamp: '2027-02-06T19:00:00.000Z', destination: ['a@acme.test', 'b@acme.test', 'c@acme.test'], tags: { company: [COMPANY] } } }) });
    await svc.handle(JSON.stringify(message));
    expect(workspaceMail.addStats).toHaveBeenCalledWith(COMPANY, '2027-02-07', { sent: 3 });
  });

  it('updates the document but counts nothing for platform mail, or for a tag that is not a company', async () => {
    const bounce = { bounceType: 'Permanent', bounceSubType: 'General', bouncedRecipients: [{ emailAddress: 'gone@acme.test' }] };
    const platform = setup();
    await platform.svc.handle(JSON.stringify(event({ eventType: 'Bounce', bounce }, false)));
    expect(platform.prisma.documentEmailOutbox.updateMany).toHaveBeenCalled();
    expect(platform.workspaceMail.addStats).not.toHaveBeenCalled();
    // Email plan slice 7: the bounced address goes on the platform's suppression list.
    expect(platform.prisma.emailSuppression.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { email: 'gone@acme.test' }, create: expect.objectContaining({ reason: 'BOUNCE' }) }),
    );

    const odd = setup();
    await odd.svc.handle(JSON.stringify(sns({ Message: JSON.stringify({ eventType: 'Bounce', bounce, mail: { messageId: 'ses-msg-0003', tags: { company: ["x'; drop table"] } } }) })));
    expect(odd.workspaceMail.addStats).not.toHaveBeenCalled();
  });

  describe('what the mail was (its kind tag) decides who the event is about', () => {
    const bounce = { bounceType: 'Permanent', bounceSubType: 'General', bouncedRecipients: [{ emailAddress: 'gone@acme.test' }] };
    const complaint = { complainedRecipients: [{ emailAddress: 'annoyed@acme.test' }], complaintFeedbackType: 'abuse' };
    const tagged = (tags: Record<string, string[]>, body: object) =>
      sns({ Message: JSON.stringify({ mail: { messageId: 'ses-msg-0004', timestamp: '2027-02-06T10:00:00.000Z', destination: ['gone@acme.test'], tags }, ...body }) });

    it("counts a business document's bounce against its workspace, never on the platform's suppression list", async () => {
      const { svc, prisma, workspaceMail } = setup();
      await svc.handle(JSON.stringify(tagged({ kind: ['business'], company: [COMPANY] }, { eventType: 'Bounce', bounce })));
      expect(workspaceMail.addStats).toHaveBeenCalledWith(COMPANY, '2027-02-06', { bounced: 1 });
      expect(workspaceMail.pauseIfUnhealthy).toHaveBeenCalledWith(COMPANY);
      expect(prisma.emailSuppression.upsert).not.toHaveBeenCalled();
      expect(prisma.companyEmailSuppression.upsert).toHaveBeenCalledTimes(1);
    });

    it('treats the workspace address and own-domain mail the same way', async () => {
      for (const kind of ['workspace', 'domain']) {
        const { svc, workspaceMail } = setup();
        await svc.handle(JSON.stringify(tagged({ kind: [kind], company: [COMPANY] }, { eventType: 'Complaint', complaint })));
        expect(workspaceMail.addStats).toHaveBeenCalledWith(COMPANY, '2027-02-06', { complained: 1 });
      }
    });

    it("only logs the copy of a customer's reply sent to the owner: its bounce suppresses nobody", async () => {
      const { svc, prisma, workspaceMail } = setup();
      await svc.handle(JSON.stringify(tagged({ kind: ['forward'] }, { eventType: 'Bounce', bounce })));
      await svc.handle(JSON.stringify(tagged({ kind: ['forward'] }, { eventType: 'Complaint', complaint })));
      expect(prisma.emailSuppression.upsert).not.toHaveBeenCalled();
      expect(prisma.companyEmailSuppression.upsert).not.toHaveBeenCalled();
      expect(prisma.user.updateMany).not.toHaveBeenCalled();
      expect(workspaceMail.addStats).not.toHaveBeenCalled();
    });

    it('ignores a company tag on mail that is not a workspace mail, so a platform bounce stays on the platform list', async () => {
      const { svc, prisma, workspaceMail } = setup();
      await svc.handle(JSON.stringify(tagged({ kind: ['platform'], company: [COMPANY] }, { eventType: 'Bounce', bounce })));
      expect(workspaceMail.addStats).not.toHaveBeenCalled();
      expect(prisma.emailSuppression.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { email: 'gone@acme.test' } }));
    });

    it('puts a bounce of internal alerts on the platform list, and leaves unknown kinds alone', async () => {
      const internal = setup();
      await internal.svc.handle(JSON.stringify(tagged({ kind: ['internal'] }, { eventType: 'Bounce', bounce })));
      expect(internal.prisma.emailSuppression.upsert).toHaveBeenCalled();
      const unknown = setup();
      await unknown.svc.handle(JSON.stringify(tagged({ kind: ['newsletter'] }, { eventType: 'Bounce', bounce })));
      expect(unknown.prisma.emailSuppression.upsert).not.toHaveBeenCalled();
      expect(unknown.workspaceMail.addStats).not.toHaveBeenCalled();
    });
  });

  describe('campaign mail (kind=marketing, mail plan 3.1)', () => {
    const RECIPIENT = '99999999-aaaa-4bbb-8ccc-dddddddddddd';
    const bounce = { bounceType: 'Permanent', bounceSubType: 'General', bouncedRecipients: [{ emailAddress: 'gone@acme.test', diagnosticCode: 'no such user' }] };
    const complaint = { complainedRecipients: [{ emailAddress: 'Annoyed@Acme.test' }], complaintFeedbackType: 'abuse' };
    const campaign = (body: object, tags: Record<string, string[]> = { kind: ['marketing'], recipient: [RECIPIENT], company: [COMPANY] }) =>
      JSON.stringify(sns({ Message: JSON.stringify({ mail: { messageId: 'ses-msg-0009', timestamp: '2027-02-06T10:00:00.000Z', destination: ['gone@acme.test'], tags }, ...body }) }));
    const rows = (prisma: ReturnType<typeof setup>['prisma']) => prisma.marketingCampaignRecipient.updateMany.mock.calls.map((c) => c[0] as { where: unknown; data: Record<string, unknown> });

    it("finds the recipient by the tag on the mail (or its message id) and marks it delivered, touching no workspace's logs or health", async () => {
      const { svc, prisma, workspaceMail } = setup();
      await expect(svc.handle(campaign({ eventType: 'Delivery' }))).resolves.toEqual({ ok: true, handled: 'delivery' });
      expect(rows(prisma)[0].where).toMatchObject({ OR: [{ id: RECIPIENT }, { providerMessageId: 'ses-msg-0009' }] });
      expect(rows(prisma)[0].data).toMatchObject({ status: 'DELIVERED' });
      expect(prisma.documentEmailOutbox.updateMany).not.toHaveBeenCalled();
      expect(prisma.systemEmailMessage.updateMany).not.toHaveBeenCalled();
      expect(workspaceMail.addStats).not.toHaveBeenCalled(); // a stray company tag does not make it a workspace's mail
    });

    it('puts a permanent bounce on the platform suppression list and marks the recipient bounced', async () => {
      const { svc, prisma, workspaceMail } = setup();
      await svc.handle(campaign({ eventType: 'Bounce', bounce }));
      expect(rows(prisma)[0].data).toMatchObject({ status: 'BOUNCED', lastError: 'Not delivered: no such user' });
      expect(prisma.emailSuppression.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { email: 'gone@acme.test' } }));
      expect(workspaceMail.pauseIfUnhealthy).not.toHaveBeenCalled();
    });

    it('does not hold a full mailbox, or an address the provider already refuses, against the person', async () => {
      const { svc, prisma } = setup();
      await svc.handle(campaign({ eventType: 'Bounce', bounce: { bounceType: 'Transient', bounceSubType: 'MailboxFull', bouncedRecipients: [{ emailAddress: 'full@acme.test' }] } }));
      await svc.handle(campaign({ eventType: 'Bounce', bounce: { ...bounce, bounceSubType: 'OnAccountSuppressionList' } }));
      expect(prisma.marketingCampaignRecipient.updateMany).not.toHaveBeenCalled();
      expect(prisma.emailSuppression.upsert).not.toHaveBeenCalled();
    });

    it("turns a spam complaint into 'no more news and offers' and nothing else: not the suppression list, not product tips", async () => {
      const { svc, prisma } = setup();
      await svc.handle(campaign({ eventType: 'Complaint', complaint }));
      expect(rows(prisma)[0].data).toMatchObject({ status: 'COMPLAINED' });
      expect(prisma.user.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.user.updateMany).toHaveBeenCalledWith({
        where: { email: 'annoyed@acme.test', marketingOptIn: true },
        data: expect.objectContaining({ marketingOptIn: false, marketingOptInSource: 'complaint' }),
      });
      expect(JSON.stringify(prisma.user.updateMany.mock.calls)).not.toContain('productTipsOptIn');
      expect(prisma.emailSuppression.upsert).not.toHaveBeenCalled(); // their sign-in codes and billing mail must still arrive
    });

    it('counts opens and clicks, once for the first and every time for the count', async () => {
      const { svc, prisma } = setup();
      await expect(svc.handle(campaign({ eventType: 'Open', open: { timestamp: '2027-02-06T10:05:00.000Z' } }))).resolves.toEqual({ ok: true, handled: 'open' });
      await expect(svc.handle(campaign({ eventType: 'Click', click: { link: 'https://example.com' } }))).resolves.toEqual({ ok: true, handled: 'click' });
      const calls = rows(prisma);
      expect(calls[0]).toMatchObject({ where: { firstOpenedAt: null }, data: { firstOpenedAt: expect.any(Date) } });
      expect(calls[1].data).toEqual({ openCount: { increment: 1 } });
      expect(calls[2]).toMatchObject({ where: { firstClickedAt: null } });
      expect(calls[3].data).toEqual({ clickCount: { increment: 1 } });
    });

    it('counts an open only for campaign mail: an open on any other mail is ignored', async () => {
      const { svc, prisma } = setup();
      await expect(svc.handle(campaign({ eventType: 'Open' }, { kind: ['business'], company: [COMPANY] }))).resolves.toEqual({ ok: true, handled: 'ignored' });
      await expect(svc.handle(campaign({ eventType: 'Open' }, { kind: ['platform'] }))).resolves.toEqual({ ok: true, handled: 'ignored' });
      expect(prisma.marketingCampaignRecipient.updateMany).not.toHaveBeenCalled();
    });

    it('marks a rejected campaign email failed', async () => {
      const { svc, prisma } = setup();
      await svc.handle(campaign({ eventType: 'Reject', reject: { reason: 'Bad content' } }));
      expect(rows(prisma)[0].data).toMatchObject({ status: 'FAILED', lastError: 'Rejected by the mail provider: Bad content' });
    });

    it('falls back to the message id when the tag is missing or not an id', async () => {
      const { svc, prisma } = setup();
      await svc.handle(campaign({ eventType: 'Delivery' }, { kind: ['marketing'], recipient: ['not-an-id'] }));
      expect(rows(prisma)[0].where).toMatchObject({ providerMessageId: 'ses-msg-0009' });
    });
  });

  it('suppresses an address that marked platform mail as spam and turns its product tips off', async () => {
    const platform = setup();
    const complaint = { complainedRecipients: [{ emailAddress: 'Annoyed@Acme.test' }], complaintFeedbackType: 'abuse' };
    await platform.svc.handle(JSON.stringify(event({ eventType: 'Complaint', complaint }, false)));
    expect(platform.prisma.emailSuppression.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { email: 'annoyed@acme.test' }, create: expect.objectContaining({ reason: 'COMPLAINT', detail: 'abuse' }) }),
    );
    expect(platform.prisma.user.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { email: 'annoyed@acme.test' }, data: expect.objectContaining({ productTipsOptIn: false }) }));
  });

  it('marks a message the provider rejected as failed', async () => {
    const { svc, prisma } = setup();
    await svc.handle(JSON.stringify(event({ eventType: 'Reject', reject: { reason: 'Bad content' } })));
    expect(prisma.documentEmailOutbox.updateMany.mock.calls[0][0].data).toEqual({ status: 'FAILED', failureCode: 'PROVIDER_REJECTED', lastError: 'Rejected by the mail provider: Bad content' });
    expect(prisma.systemEmailMessage.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'FAILED', failureCode: 'PROVIDER_REJECTED' });
  });

  it('ignores events it has no use for, and a message with no body it can read', async () => {
    const { svc, prisma, workspaceMail } = setup();
    await expect(svc.handle(JSON.stringify(event({ eventType: 'Open' })))).resolves.toEqual({ ok: true, handled: 'ignored' });
    await expect(svc.handle(JSON.stringify(sns({ Message: 'Successfully validated SNS topic' })))).resolves.toEqual({ ok: true, handled: 'ignored' });
    await expect(svc.handle(JSON.stringify(sns({ Message: JSON.stringify({ eventType: 'Delivery', mail: {} }) })))).resolves.toEqual({ ok: true, handled: 'ignored' });
    expect(prisma.documentEmailOutbox.updateMany).not.toHaveBeenCalled();
    expect(workspaceMail.addStats).not.toHaveBeenCalled();
  });
});

describe('pausing a workspace', () => {
  const bounce = { bounceType: 'Permanent', bounceSubType: 'General', bouncedRecipients: [{ emailAddress: 'gone@acme.test' }] };

  it('tells the platform admin when a workspace is paused', async () => {
    const { svc, notifications } = setup({ paused: 'too many emails went to addresses that do not exist (6 of 40 in the last 7 days)' });
    await svc.handle(JSON.stringify(event({ eventType: 'Bounce', bounce })));
    expect(notifications.dispatch).toHaveBeenCalledWith(expect.objectContaining({
      notificationKey: 'workspace_mail_paused', severity: 'HIGH', companyId: COMPANY, referenceId: COMPANY, emailImmediate: true,
      title: 'Workspace mail paused: Ramraj Cotton', message: expect.stringContaining('6 of 40 in the last 7 days'),
    }));
  });

  it('says nothing while the workspace stays healthy', async () => {
    const { svc, notifications } = setup({ paused: null });
    await svc.handle(JSON.stringify(event({ eventType: 'Bounce', bounce })));
    expect(notifications.dispatch).not.toHaveBeenCalled();
  });

  it('still records the event when the alert cannot be raised', async () => {
    const { svc, notifications, prisma } = setup({ paused: 'too many recipients marked the emails as spam (2 of 30 in the last 7 days)' });
    notifications.dispatch.mockRejectedValue(new Error('mail down'));
    await expect(svc.handle(JSON.stringify(event({ eventType: 'Complaint', complaint: {} })))).resolves.toEqual({ ok: true, handled: 'complaint' });
    expect(prisma.documentEmailOutbox.updateMany).toHaveBeenCalled();
  });
});
