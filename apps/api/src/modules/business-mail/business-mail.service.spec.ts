import { DocumentEmailStatus } from '@prisma/client';
import { MailRefusedError, withMailSender } from '../../common/mail/mail-failure';
import { BusinessMailService } from './business-mail.service';
import { FakeOutbox } from './fake-outbox.testing';

const COMPANY = '11111111-1111-4111-8111-111111111111';

function setup(over: { sendTenantMail?: jest.Mock; suppressed?: string[] } = {}) {
  const outbox = new FakeOutbox();
  const suppressions = (over.suppressed ?? []).map((email) => ({ email }));
  const prisma = {
    documentEmailOutbox: outbox,
    companyEmailSuppression: { findMany: jest.fn(async ({ where }: any) => suppressions.filter((s) => where.email.in.includes(s.email))) },
    emailDeliveryLog: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  const mail = { sendTenantMail: over.sendTenantMail ?? jest.fn().mockResolvedValue({ messageId: '<m1@x>', providerMessageId: 'ses-1', sentVia: 'relay' }) };
  const queue = { add: jest.fn().mockResolvedValue(undefined) };
  const service = new BusinessMailService(prisma as never, mail as never, queue as never);
  return { service, outbox, prisma, mail, queue };
}

const input = (over: Record<string, unknown> = {}) => ({
  companyId: COMPANY,
  entityType: 'rfq',
  entityId: null,
  templateId: 'rfq_invite',
  message: { to: 'Buyer@Acme.test', subject: 'Quote request', text: 'Hi', html: '<p>Hi</p>', fromName: 'Ramraj Cotton' },
  ...over,
});

describe('BusinessMailService.deliver', () => {
  it('writes the mail to the log, sends it, and records how it went out', async () => {
    const { service, outbox, mail } = setup();
    const result = await service.deliver(input());
    expect(result).toMatchObject({ sent: true, queued: false, status: 'sent', sentVia: 'relay' });
    // The outbox row is the log, so the mail service is told not to write a system row as well.
    expect(mail.sendTenantMail).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ to: 'buyer@acme.test', subject: 'Quote request', fromName: 'Ramraj Cotton' }), { outboxLogged: true });
    expect(outbox.get(result.outboxId)).toMatchObject({
      status: DocumentEmailStatus.SENT, recipient: 'buyer@acme.test', senderMode: 'relay', providerMessageId: 'ses-1', subject: 'Quote request', bodyHtml: '<p>Hi</p>', processingAt: null, failureCode: null,
    });
  });

  it('records From and Reply-To of a sent mail', async () => {
    const sendTenantMail = jest.fn().mockResolvedValue({ messageId: '<m1@x>', sentVia: 'relay', from: 'no-reply@softdigitconsulting.com', fromName: 'Ramraj Cotton via SoftdigitIMS', replyTo: 'shop@ramraj.test' });
    const { service, outbox } = setup({ sendTenantMail });
    const result = await service.deliver(input({ templateId: 'payment_request' }));
    expect(outbox.get(result.outboxId)).toMatchObject({ senderMode: 'relay', fromEmail: 'no-reply@softdigitconsulting.com', fromName: 'Ramraj Cotton via SoftdigitIMS', replyTo: 'shop@ramraj.test' });
  });

  it('records the sender of a failed relay send too, so the Control Center still lists it as no-reply mail', async () => {
    const refused = withMailSender(new MailRefusedError('CAP_REACHED', 'Daily limit reached'), { sentVia: 'relay', fromEmail: 'no-reply@softdigitconsulting.com', fromName: 'Ramraj Cotton via SoftdigitIMS', replyTo: 'shop@ramraj.test' });
    const { service, outbox } = setup({ sendTenantMail: jest.fn().mockRejectedValue(refused) });
    const result = await service.deliver(input({ templateId: 'payment_request' }));
    expect(result).toMatchObject({ sent: false, status: 'failed', failureCode: 'CAP_REACHED' });
    expect(outbox.get(result.outboxId)).toMatchObject({ status: DocumentEmailStatus.FAILED, senderMode: 'relay', fromEmail: 'no-reply@softdigitconsulting.com' });
  });

  it('records no sender when the send failed before one was chosen', async () => {
    const { service, outbox } = setup({ sendTenantMail: jest.fn().mockRejectedValue(new MailRefusedError('PAUSED', 'Paused')) });
    const result = await service.deliver(input({ templateId: 'payment_request' }));
    expect(outbox.get(result.outboxId)).toMatchObject({ status: DocumentEmailStatus.FAILED, failureCode: 'PAUSED' });
    expect(outbox.get(result.outboxId)?.senderMode ?? null).toBeNull();
  });

  it('sends once for one idempotency key and answers the second call with the first one outcome', async () => {
    const { service, outbox, mail } = setup();
    const first = await service.deliver(input({ idempotencyKey: 'reminder:inv-1:2027-02-06' }));
    const second = await service.deliver(input({ idempotencyKey: 'reminder:inv-1:2027-02-06' }));
    expect(first.replayed).toBeUndefined();
    expect(second).toMatchObject({ replayed: true, sent: true, outboxId: first.outboxId, sentVia: 'relay' });
    expect(mail.sendTenantMail).toHaveBeenCalledTimes(1);
    expect(outbox.rows).toHaveLength(1);
  });

  it('keeps a failed mail on its key, unless the caller asks for another try', async () => {
    const sendTenantMail = jest.fn().mockRejectedValueOnce(new MailRefusedError('PAUSED', 'Paused')).mockResolvedValue({ messageId: '<m2@x>', sentVia: 'relay' });
    const { service, outbox } = setup({ sendTenantMail });
    await service.deliver(input({ idempotencyKey: 'k1' }));
    await expect(service.deliver(input({ idempotencyKey: 'k1' }))).resolves.toMatchObject({ replayed: true, sent: false, queued: false });
    expect(sendTenantMail).toHaveBeenCalledTimes(1);

    await expect(service.deliver(input({ idempotencyKey: 'k1', resendFailed: true }))).resolves.toMatchObject({ sent: true });
    // A sent mail keeps its key, whatever the caller asks.
    await expect(service.deliver(input({ idempotencyKey: 'k1', resendFailed: true }))).resolves.toMatchObject({ replayed: true, sent: true });
    expect(sendTenantMail).toHaveBeenCalledTimes(2);
    expect(outbox.rows).toHaveLength(2);
  });

  it('says that a replayed mail is on its first attempt, and no longer once it is left to the retry queue', async () => {
    const { service, outbox } = setup();
    const first = await service.deliver(input({ idempotencyKey: 'k1', mode: 'queue' }));
    await expect(service.deliver(input({ idempotencyKey: 'k1' }))).resolves.toMatchObject({ queued: true, inFlight: true });
    outbox.get(first.outboxId).retryCount = 1;
    const later = await service.deliver(input({ idempotencyKey: 'k1' }));
    expect(later).toMatchObject({ replayed: true, queued: true });
    expect(later.inFlight).toBeUndefined();
  });

  it('keeps the same key apart between workspaces', async () => {
    const { service, outbox } = setup();
    await service.deliver(input({ idempotencyKey: 'k1' }));
    await service.deliver(input({ idempotencyKey: 'k1', companyId: '22222222-2222-4222-8222-222222222222' }));
    expect(outbox.rows).toHaveLength(2);
  });

  it('does not send to an address this workspace has bounced to, and says why', async () => {
    const { service, mail } = setup({ suppressed: ['buyer@acme.test'] });
    const result = await service.deliver(input());
    expect(result).toMatchObject({ sent: false, queued: false, status: 'failed', failureCode: 'SUPPRESSED' });
    expect(result.error).toMatch(/no longer receives email from your workspace/);
    expect(mail.sendTenantMail).not.toHaveBeenCalled();
  });

  it('drops a blocked copy address and still sends to the others', async () => {
    const { service, mail } = setup({ suppressed: ['bad@acme.test'] });
    const result = await service.deliver(input({ message: { to: 'buyer@acme.test', cc: ['bad@acme.test', 'ok@acme.test'], subject: 's', text: 't', html: '<p>t</p>' } }));
    expect(result.sent).toBe(true);
    expect(mail.sendTenantMail.mock.calls[0][1].cc).toEqual(['ok@acme.test']);
  });

  it('fails at once, with a code, when the workspace may not send, and does not retry', async () => {
    const sendTenantMail = jest.fn().mockRejectedValue(new MailRefusedError('PAUSED', 'Sending from the SoftdigitIMS address is paused for your workspace.'));
    const { service, outbox, queue } = setup({ sendTenantMail });
    const result = await service.deliver(input());
    expect(result).toMatchObject({ sent: false, queued: false, failureCode: 'PAUSED' });
    expect(outbox.get(result.outboxId)).toMatchObject({ status: DocumentEmailStatus.FAILED, failureCode: 'PAUSED', processingAt: null });
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('retries a mail server that fails for a reason that can pass', async () => {
    const sendTenantMail = jest.fn().mockRejectedValue(new Error('connect ECONNRESET'));
    const { service, outbox, queue } = setup({ sendTenantMail });
    const result = await service.deliver(input());
    expect(result).toMatchObject({ sent: false, queued: true, status: 'pending_send' });
    expect(outbox.get(result.outboxId)).toMatchObject({ status: DocumentEmailStatus.PENDING_SEND, retryCount: 1, lastError: 'connect ECONNRESET', failureCode: null });
    expect(queue.add).toHaveBeenCalledWith('retry', { outboxId: result.outboxId }, expect.objectContaining({ delay: expect.any(Number) }));
  });

  it('never retries mail that carried a file that is not kept', async () => {
    const sendTenantMail = jest.fn().mockRejectedValue(new Error('connect ECONNRESET'));
    const { service, outbox, queue } = setup({ sendTenantMail });
    const result = await service.deliver(input({ message: { to: 'a@b.test', subject: 's', text: 't', html: 'h', attachments: [{ filename: 's.pdf', content: Buffer.from('x') }] } }));
    expect(result).toMatchObject({ sent: false, queued: false, failureCode: 'TRANSIENT' });
    expect(outbox.get(result.outboxId).status).toBe(DocumentEmailStatus.FAILED);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('queues a message without sending when asked to', async () => {
    const { service, outbox, mail, queue } = setup();
    const result = await service.deliver(input({ mode: 'queue' }));
    expect(result).toMatchObject({ sent: false, queued: true });
    expect(mail.sendTenantMail).not.toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(outbox.get(result.outboxId)).toMatchObject({ status: DocumentEmailStatus.PENDING_SEND, processingAt: null });
  });

  it('writes the dedupe log when the mail asks for it', async () => {
    const { service, prisma } = setup();
    await service.deliver(input({ entityId: '33333333-3333-4333-8333-333333333333', dedupe: true, templateId: 'payment_reminder' }));
    expect(prisma.emailDeliveryLog.createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
  });
});

describe('BusinessMailService claim', () => {
  const pending = async (service: BusinessMailService) => (await service.deliver(input({ mode: 'queue' }))).outboxId;

  it('lets exactly one of two workers take a row', async () => {
    const { service } = setup();
    const id = await pending(service);
    const taken = await Promise.all([service.claim(id), service.claim(id)]);
    expect(taken.filter(Boolean)).toHaveLength(1);
  });

  it('does not let a worker take a row that is already sent or failed', async () => {
    const { service, outbox } = setup();
    const id = await pending(service);
    outbox.get(id).status = DocumentEmailStatus.SENT;
    expect(await service.claim(id)).toBe(false);
    outbox.get(id).status = DocumentEmailStatus.FAILED;
    expect(await service.claim(id)).toBe(false);
  });

  it('lets another worker take over a claim left by one that died', async () => {
    const { service, outbox } = setup();
    const id = await pending(service);
    expect(await service.claim(id)).toBe(true);
    expect(await service.claim(id)).toBe(false);
    outbox.get(id).processingAt = new Date(Date.now() - 11 * 60_000);
    expect(await service.claim(id)).toBe(true);
    expect(outbox.get(id).attempts).toBe(2);
  });

  it('can be taken again after it is released', async () => {
    const { service } = setup();
    const id = await pending(service);
    await service.claim(id);
    await service.release(id);
    expect(await service.claim(id)).toBe(true);
  });
});

describe('BusinessMailService.scheduleRetry', () => {
  it('fails a row for good after the last retry, with a code', async () => {
    const { service, outbox } = setup();
    const id = (await service.deliver(input({ mode: 'queue' }))).outboxId;
    outbox.get(id).retryCount = 5;
    await service.scheduleRetry(id, 'still down');
    expect(outbox.get(id)).toMatchObject({ status: DocumentEmailStatus.FAILED, failureCode: 'TRANSIENT', lastError: 'still down' });
  });

  it('leaves a row that is already sent or failed alone', async () => {
    const { service, outbox, queue } = setup();
    const id = (await service.deliver(input({ mode: 'queue' }))).outboxId;
    outbox.get(id).status = DocumentEmailStatus.SENT;
    await service.scheduleRetry(id, 'late');
    expect(outbox.get(id).status).toBe(DocumentEmailStatus.SENT);
    expect(queue.add).toHaveBeenCalledTimes(1);
  });
});

describe('BusinessMailService.sweep', () => {
  const minutes = (n: number) => new Date(Date.now() - n * 60_000);

  /** A queued email whose job was lost: it has been idle for `idleMinutes`. */
  async function stranded(s: ReturnType<typeof setup>, idleMinutes: number, over: Record<string, unknown> = {}) {
    const id = (await s.service.deliver(input({ mode: 'queue' }))).outboxId;
    Object.assign(s.outbox.get(id), { updatedAt: minutes(idleMinutes), createdAt: minutes(idleMinutes), ...over });
    s.queue.add.mockClear();
    return id;
  }

  it('hands an email that nothing is working on back to the queue', async () => {
    const s = setup();
    const id = await stranded(s, 20);
    await expect(s.service.sweep()).resolves.toEqual({ redispatched: 1, failed: 0 });
    expect(s.queue.add).toHaveBeenCalledWith('retry', { outboxId: id }, expect.objectContaining({ jobId: expect.stringContaining(`document-email-${id}-sweep-`) }));
  });

  it('leaves alone an email that is new, being sent, waiting for its retry, or already done', async () => {
    const s = setup();
    await stranded(s, 5);
    await stranded(s, 30, { processingAt: minutes(2) });
    await stranded(s, 30, { nextRetryAt: new Date(Date.now() + 10 * 60_000) });
    await stranded(s, 30, { status: DocumentEmailStatus.SENT });
    await expect(s.service.sweep()).resolves.toEqual({ redispatched: 0, failed: 0 });
    expect(s.queue.add).not.toHaveBeenCalled();
  });

  it('takes up an email whose worker died, and one whose retry time has passed', async () => {
    const s = setup();
    await stranded(s, 30, { processingAt: minutes(15) });
    await stranded(s, 30, { nextRetryAt: minutes(3) });
    await expect(s.service.sweep()).resolves.toEqual({ redispatched: 2, failed: 0 });
  });

  it('ends an email that could not be sent for a day, with the reason', async () => {
    const s = setup();
    const id = await stranded(s, 25 * 60);
    await expect(s.service.sweep()).resolves.toEqual({ redispatched: 0, failed: 1 });
    expect(s.outbox.get(id)).toMatchObject({ status: DocumentEmailStatus.FAILED, failureCode: 'STUCK', processingAt: null });
    expect(s.queue.add).not.toHaveBeenCalled();
  });

  it('ends an email that carried a file that was not kept, since it cannot be sent again from here', async () => {
    const s = setup();
    const id = await stranded(s, 20, { payloadJson: { kind: 'prepared', transientAttachments: true } });
    await expect(s.service.sweep()).resolves.toEqual({ redispatched: 0, failed: 1 });
    expect(s.outbox.get(id).lastError).toMatch(/not kept/);
  });
});
