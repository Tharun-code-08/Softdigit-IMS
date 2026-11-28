import { createSign, generateKeyPairSync } from 'crypto';
import { ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { snsStringToSign, type SnsMessage } from '../../common/mail/sns-message';
import { SnsGateService } from '../email-senders/sns-gate.service';
import { MailTooLargeError } from './mail-inbound-store';
import { MailInboundService, type InboundMailJob } from './mail-inbound.service';

/**
 * Mail plan slice 4: what the received-mail webhook believes and queues, and what the job
 * refuses before reading anything. What it keeps is covered against a real database in
 * test/mail-inbound.e2e-spec.ts.
 */
const TOPIC = 'arn:aws:sns:ap-south-1:123456789012:ses-inbound';
const BUCKET = 'softdigit-inbound-mail';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
let counter = 0;

function sns(over: Partial<SnsMessage> = {}): SnsMessage {
  const message = {
    Type: 'Notification', MessageId: `sns-${++counter}`, TopicArn: TOPIC, Message: '{}', Timestamp: '2027-02-07T10:00:00.000Z',
    SignatureVersion: '2', Signature: '', SigningCertURL: 'https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-abc.pem', ...over,
  } as SnsMessage;
  message.Signature = createSign('RSA-SHA256').update(snsStringToSign(message), 'utf8').sign(privateKey, 'base64');
  return message;
}
const received = (over: { receipt?: object; mail?: object; notificationType?: string } = {}) =>
  sns({
    Message: JSON.stringify({
      notificationType: over.notificationType ?? 'Received',
      mail: { messageId: 'ses-in-0001', timestamp: '2027-02-07T09:59:58.000Z', ...over.mail },
      receipt: {
        recipients: ['ramraj@mail.softdigitconsulting.com'], spamVerdict: { status: 'PASS' }, virusVerdict: { status: 'PASS' }, spfVerdict: { status: 'PASS' },
        dkimVerdict: { status: 'GRAY' }, dmarcVerdict: { status: 'PASS' }, action: { type: 'S3', bucketName: BUCKET, objectKey: 'inbound/ses-in-0001' }, ...over.receipt,
      },
    }),
  });
const job = (over: Partial<InboundMailJob> = {}): InboundMailJob => ({
  providerMessageId: 'ses-in-0001', receivedAt: '2027-02-07T09:59:58.000Z', recipients: ['ramraj@mail.softdigitconsulting.com'], bucket: BUCKET, key: 'inbound/ses-in-0001',
  verdicts: { spam: 'PASS', virus: 'PASS', spf: 'PASS', dkim: 'PASS', dmarc: 'PASS' }, ...over,
});

function setup(opts: { topic?: string; bucket?: string | null; workspaces?: object[] } = {}) {
  const config = { get: (key: string) => (key === 'SES_INBOUND_TOPIC_ARN' ? (opts.topic ?? TOPIC) : undefined) };
  const gate = new SnsGateService(null);
  gate.fetchCertificate = jest.fn(async () => publicKey.export({ type: 'spki', format: 'pem' }).toString());
  gate.confirmSubscription = jest.fn(async () => undefined);
  const workspaceMail = { findByRecipients: jest.fn().mockResolvedValue(opts.workspaces ?? []), domain: () => 'mail.softdigitconsulting.com' };
  const store = { bucket: () => (opts.bucket === undefined ? BUCKET : opts.bucket), fetch: jest.fn() };
  const queue = { add: jest.fn().mockResolvedValue({ id: 'j1' }) };
  const prisma = { mailMessage: { findUnique: jest.fn() } };
  const svc = new MailInboundService(prisma as never, config as never, gate, workspaceMail as never, store as never, {} as never, {} as never, queue as never, null);
  return { svc, gate, workspaceMail, store, queue, prisma };
}

const savedTopic = process.env.SES_INBOUND_TOPIC_ARN;
beforeAll(() => { delete process.env.SES_INBOUND_TOPIC_ARN; });
afterAll(() => { if (savedTopic === undefined) delete process.env.SES_INBOUND_TOPIC_ARN; else process.env.SES_INBOUND_TOPIC_ARN = savedTopic; });

describe('the received-mail webhook', () => {
  it('is off until both the topic and the bucket are configured', async () => {
    await expect(setup({ topic: '' }).svc.handleWebhook(JSON.stringify(received()))).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup({ bucket: null }).svc.handleWebhook(JSON.stringify(received()))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('queues a signed announcement with where the message is and Amazon\'s checks on it', async () => {
    const { svc, queue } = setup();
    await expect(svc.handleWebhook(JSON.stringify(received()))).resolves.toEqual({ ok: true, handled: 'queued' });
    expect(queue.add).toHaveBeenCalledWith(
      'ingest',
      {
        providerMessageId: 'ses-in-0001', receivedAt: '2027-02-07T09:59:58.000Z', recipients: ['ramraj@mail.softdigitconsulting.com'], bucket: BUCKET, key: 'inbound/ses-in-0001',
        verdicts: { spam: 'PASS', virus: 'PASS', spf: 'PASS', dkim: 'GRAY', dmarc: 'PASS' }, dmarcPolicy: undefined,
      },
      { jobId: 'inbound-ses-in-0001' },
    );
  });

  it('queues nothing for a forged message, another topic, or a body that is not from SNS', async () => {
    const { svc, queue, gate } = setup();
    await expect(svc.handleWebhook(JSON.stringify({ ...received(), Signature: 'AAAA' }))).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(svc.handleWebhook('hello')).rejects.toBeInstanceOf(UnauthorizedException);
    (gate.fetchCertificate as jest.Mock).mockClear();
    await expect(svc.handleWebhook(JSON.stringify(sns({ TopicArn: 'arn:aws:sns:ap-south-1:999999999999:other' })))).rejects.toBeInstanceOf(ForbiddenException);
    expect(gate.fetchCertificate).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('reads only our own bucket, whatever the announcement names', async () => {
    const { svc, queue } = setup();
    const elsewhere = received({ receipt: { action: { type: 'S3', bucketName: 'someone-elses-bucket', objectKey: 'x' } } });
    await expect(svc.handleWebhook(JSON.stringify(elsewhere))).resolves.toEqual({ ok: true, handled: 'ignored' });
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('ignores announcements that are not a stored message', async () => {
    const { svc, queue } = setup();
    for (const message of [
      received({ notificationType: 'Bounce' }),
      received({ receipt: { action: { type: 'SNS' } } }),
      received({ mail: { messageId: '' } }),
      sns({ Message: 'Successfully validated SNS topic for Amazon SES event publishing.' }),
    ]) {
      await expect(svc.handleWebhook(JSON.stringify(message))).resolves.toEqual({ ok: true, handled: 'ignored' });
    }
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('confirms the subscription of its own topic', async () => {
    const { svc, gate } = setup();
    const link = 'https://sns.ap-south-1.amazonaws.com/?Action=ConfirmSubscription&Token=tok';
    await expect(svc.handleWebhook(JSON.stringify(sns({ Type: 'SubscriptionConfirmation', SubscribeURL: link, Token: 'tok' })))).resolves.toEqual({ ok: true, handled: 'subscription-confirmed' });
    expect(gate.confirmSubscription).toHaveBeenCalledWith(link);
  });
});

describe('what the job refuses before reading the message', () => {
  const workspace = { companyId: 'co-1', name: 'ramraj', email: 'ramraj@mail.softdigitconsulting.com', displayName: 'Ramraj', forwardToEmail: 'owner@ramraj.test' };

  it('discards spam, a virus, and mail forged in the name of a domain that asks for refusal', async () => {
    for (const [over, reason] of [
      [{ verdicts: { spam: 'FAIL', virus: 'PASS' } }, 'spam'],
      [{ verdicts: { spam: 'PASS', virus: 'FAIL' } }, 'virus'],
      [{ verdicts: { dmarc: 'FAIL' }, dmarcPolicy: 'REJECT' }, 'forged sender'],
    ] as const) {
      const { svc, store, workspaceMail } = setup({ workspaces: [workspace] });
      await expect(svc.ingest(job(over))).resolves.toEqual({ stored: 0, discarded: reason });
      expect(workspaceMail.findByRecipients).not.toHaveBeenCalled();
      expect(store.fetch).not.toHaveBeenCalled();
    }
  });

  it('does not discard a failed check the sender\'s domain does not ask to be enforced', async () => {
    const { svc, store } = setup({ workspaces: [workspace] });
    store.fetch.mockRejectedValue(new MailTooLargeError(50_000_000));
    // It gets as far as reading the message: the DMARC failure alone did not stop it.
    await expect(svc.ingest(job({ verdicts: { dmarc: 'FAIL' }, dmarcPolicy: 'none' }))).resolves.toEqual({ stored: 0, discarded: 'too large' });
    expect(store.fetch).toHaveBeenCalledWith(BUCKET, 'inbound/ses-in-0001');
  });

  it('discards mail for an address nobody holds without downloading it', async () => {
    const { svc, store } = setup({ workspaces: [] });
    await expect(svc.ingest(job())).resolves.toEqual({ stored: 0, discarded: 'no such address' });
    expect(store.fetch).not.toHaveBeenCalled();
  });

  it('discards a job that names another bucket', async () => {
    const { svc, store } = setup({ workspaces: [workspace] });
    await expect(svc.ingest(job({ bucket: 'someone-elses-bucket' }))).resolves.toEqual({ stored: 0, discarded: 'unexpected bucket' });
    expect(store.fetch).not.toHaveBeenCalled();
  });

  it('lets the queue retry when the bucket cannot be read', async () => {
    const { svc, store } = setup({ workspaces: [workspace] });
    store.fetch.mockRejectedValue(new Error('ECONNRESET'));
    await expect(svc.ingest(job())).rejects.toThrow('ECONNRESET');
  });

  it('discards a message with no sender', async () => {
    const { svc, store } = setup({ workspaces: [workspace] });
    store.fetch.mockResolvedValue(Buffer.from('Subject: hello\r\n\r\nno from header here\r\n'));
    await expect(svc.ingest(job())).resolves.toEqual({ stored: 0, discarded: 'no sender' });
  });
});
