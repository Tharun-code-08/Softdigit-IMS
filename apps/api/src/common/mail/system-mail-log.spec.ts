import { ConfigService } from '@nestjs/config';
import { MailService } from './mail.service';
import { PlatformMailProcessor } from './platform-mail.processor';
import { PLATFORM_MAIL_ATTEMPTS } from './platform-mail.constants';
import { maskSubject, recordSystemMessage } from './system-mail-log';

/**
 * Every email the platform sends itself (codes, notices, alerts) leaves one row in the system email
 * log with how it ended. Codes and links are logged without their body, and a log that cannot be
 * written never stops the mail.
 */
function setup(env: Record<string, string> = { MAIL_TRANSPORT: 'json' }, opts: { suppressed?: boolean } = {}) {
  const created: Array<Record<string, any>> = [];
  const prisma = {
    systemEmailMessage: { create: jest.fn(async ({ data }: { data: Record<string, any> }) => { created.push(data); return data; }) },
    emailSuppression: { findUnique: jest.fn(async () => (opts.suppressed ? { email: 'x', reason: 'BOUNCE' } : null)) },
  };
  const queue = { add: jest.fn().mockResolvedValue(undefined) };
  const config = { get: (key: string) => env[key] } as unknown as ConfigService;
  const service = new MailService(config, null, prisma as never, queue as never);
  return { service, prisma, queue, created };
}

const mail = { to: 'Person@Example.com', subject: 'Welcome to SoftdigitIMS', text: 'hi', html: '<p>hi</p>', template: 'account_notice' as const };

describe('maskSubject', () => {
  it('hides any run of four digits or more, and keeps the rest', () => {
    expect(maskSubject('Your code is 482913')).toBe('Your code is ••••');
    expect(maskSubject('Invoice 12 for ₹2500')).toBe('Invoice 12 for ₹••••');
    expect(maskSubject('Welcome')).toBe('Welcome');
  });
});

describe('MailService.sendPlatformMail writes the system email log', () => {
  it('logs a sent mail with its recipient, subject and body', async () => {
    const { service, created } = setup();
    await service.sendPlatformMail(mail);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ kind: 'platform', recipient: 'person@example.com', subject: 'Welcome to SoftdigitIMS', sensitive: false, bodyHtml: '<p>hi</p>', status: 'SENT', companyId: null, failureCode: null });
    expect(created[0].sentAt).toBeInstanceOf(Date);
  });

  it('keeps no body and a masked subject for a code or a link', async () => {
    const { service, created } = setup();
    await service.sendPlatformMail({ ...mail, subject: 'Your code is 482913', html: '<p>482913</p>', sensitive: true });
    expect(created[0]).toMatchObject({ sensitive: true, subject: 'Your code is ••••', bodyHtml: null, status: 'SENT' });
    expect(JSON.stringify(created[0])).not.toContain('482913');
  });

  it('logs a mail about a workspace against that workspace, as a notice', async () => {
    const { service, created } = setup();
    await service.sendPlatformMail({ ...mail, companyId: 'co-1' });
    expect(created[0]).toMatchObject({ kind: 'notice', companyId: 'co-1' });
  });

  it('logs the failure with its reason and still throws it', async () => {
    const { service, created } = setup({ MAIL_TRANSPORT: 'json' });
    jest.spyOn(service as never, 'sendMail' as never).mockRejectedValue(new Error('connect ECONNRESET') as never);
    await expect(service.sendPlatformMail(mail)).rejects.toThrow('ECONNRESET');
    expect(created[0]).toMatchObject({ status: 'FAILED', failureCode: 'TRANSIENT', lastError: 'connect ECONNRESET', sentAt: null });
  });

  it('logs an address on the suppression list as suppressed, without sending', async () => {
    const { service, created } = setup({ MAIL_TRANSPORT: 'json' }, { suppressed: true });
    const send = jest.spyOn(service as never, 'sendMail' as never);
    await expect(service.sendPlatformMail(mail)).rejects.toThrow(/no longer receives/);
    expect(send).not.toHaveBeenCalled();
    expect(created[0]).toMatchObject({ status: 'SUPPRESSED', failureCode: 'SUPPRESSED' });
  });

  it('does not stop the mail when the log cannot be written', async () => {
    const { service, prisma } = setup();
    prisma.systemEmailMessage.create.mockRejectedValue(new Error('db down'));
    await expect(service.sendPlatformMail(mail)).resolves.toBeDefined();
  });
});

describe('recordSystemMessage', () => {
  it('does nothing without a database', async () => {
    await expect(recordSystemMessage(null, { kind: 'platform', to: 'a@b.c', subject: 's', html: 'h', sensitive: false, status: 'SENT' })).resolves.toBeUndefined();
  });
});

describe('MailService.sendPlatformMailLater', () => {
  it('queues the mail for five attempts with a growing delay when a provider sends it', async () => {
    // MAIL_TRANSPORT is named so a json transport in the process environment (ci-local sets one) cannot decide this test.
    const { service, queue, created } = setup({ MAIL_TRANSPORT: 'smtp', SMTP_HOST: 'smtp.example.com' });
    await expect(service.sendPlatformMailLater(mail)).resolves.toEqual({ queued: true });
    expect(queue.add).toHaveBeenCalledWith('send', mail, expect.objectContaining({ attempts: PLATFORM_MAIL_ATTEMPTS, backoff: expect.objectContaining({ type: 'exponential' }) }));
    // Logged by the worker when it ends, not now.
    expect(created).toHaveLength(0);
  });

  it('sends at once when the queue is unavailable', async () => {
    const { service, queue, created } = setup({ MAIL_TRANSPORT: 'json' });
    queue.add.mockRejectedValue(new Error('redis down'));
    await expect(service.sendPlatformMailLater(mail)).resolves.toEqual({ queued: false });
    expect(created[0]).toMatchObject({ status: 'SENT' });
  });
});

describe('PlatformMailProcessor', () => {
  const job = (attemptsMade: number) => ({ data: mail, attemptsMade, opts: { attempts: PLATFORM_MAIL_ATTEMPTS } }) as never;

  function worker(deliver: jest.Mock) {
    const logged: Array<Record<string, any>> = [];
    const mailService = {
      deliverPlatformMail: deliver,
      logPlatformMail: jest.fn(async (_args: unknown, outcome: Record<string, any>) => { logged.push(outcome); }),
    };
    return { processor: new PlatformMailProcessor(mailService as never), logged };
  }

  it('logs the mail once, as sent', async () => {
    const { processor, logged } = worker(jest.fn().mockResolvedValue({ messageId: 'm', providerMessageId: 'p' }));
    await processor.process(job(0));
    expect(logged).toEqual([expect.objectContaining({ status: 'SENT', attempts: 1 })]);
  });

  it('lets the queue retry a failure that can pass, without logging it yet', async () => {
    const { processor, logged } = worker(jest.fn().mockRejectedValue(new Error('connect ECONNRESET')));
    await expect(processor.process(job(1))).rejects.toThrow('ECONNRESET');
    expect(logged).toHaveLength(0);
  });

  it('logs a failure once the last attempt has failed, and stops', async () => {
    const { processor, logged } = worker(jest.fn().mockRejectedValue(new Error('connect ECONNRESET')));
    await expect(processor.process(job(PLATFORM_MAIL_ATTEMPTS - 1))).resolves.toMatchObject({ ok: false });
    expect(logged).toEqual([expect.objectContaining({ status: 'FAILED', attempts: PLATFORM_MAIL_ATTEMPTS })]);
  });
});
