import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import type { EmailSenderService } from '../../modules/email-senders/email-sender.service';
import type { ResolvedRelaySender, ResolvedWorkspaceAddressSender } from '../../modules/email-senders/email-sender.constants';
import { MailRefusedError, mailSenderOf } from './mail-failure';
import { MailService } from './mail.service';

jest.mock('nodemailer');

/**
 * No-reply mail in the Control Center: a workspace's mail sent from the platform address ("<Shop> via SoftdigitIMS")
 * is written to the system email log by default, whether it was sent, refused or failed, unless the caller's outbox row
 * records it. Platform mail keeps the kind its caller gave and records its template and sender.
 */
const ENV = { MAIL_TRANSPORT: 'smtp', SMTP_HOST: 'email-smtp.ap-south-1.amazonaws.com', SMTP_USER: 'AKIAEXAMPLEKEY', SMTP_PASS: 'secret', MAIL_FROM: 'no-reply@softdigitconsulting.com', MAIL_REPLY_TO: 'office@softdigitconsulting.com' };
const ENV_KEYS = ['MAIL_TRANSPORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM', 'MAIL_REPLY_TO', 'MAIL_BCC', 'SES_CONFIGURATION_SET', 'SES_BUSINESS_CONFIGURATION_SET'];
const relay: ResolvedRelaySender = { mode: 'platform_relay', companyId: 'co-1', fromName: 'Ramraj Cotton', replyTo: 'shop@ramraj.test', dailyCap: 25 };
const workspace: ResolvedWorkspaceAddressSender = {
  mode: 'workspace_address', senderId: 'addr-1', companyId: 'co-1', fromEmail: 'ramraj@mail.softdigitconsulting.com', fromName: 'Ramraj Cotton',
  replyTo: 'owner@ramraj.test', senderEmail: 'ramraj@mail.softdigitconsulting.com', displayName: 'Ramraj Cotton', dailyCap: 200,
};
const message = { to: 'Buyer@Acme.test', subject: 'Payment reminder: INV-7', text: 'Hello', html: '<p>Please pay INV-7</p>' };

const transport = { verify: jest.fn(), sendMail: jest.fn() };
let savedEnv: Record<string, string | undefined>;

function setup(opts: { sender?: ResolvedRelaySender | ResolvedWorkspaceAddressSender; suppressed?: 'BOUNCE' | 'COMPLAINT' } = {}) {
  const created: Array<Record<string, unknown>> = [];
  const prisma = {
    systemEmailMessage: { create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => { created.push(data); return data; }) },
    emailSuppression: { findUnique: jest.fn(async () => (opts.suppressed ? { email: 'buyer@acme.test', reason: opts.suppressed } : null)) },
  };
  const senders = {
    resolveBusinessSender: jest.fn().mockResolvedValue(opts.sender ?? relay),
    reserveRelay: jest.fn().mockResolvedValue(undefined),
    releaseRelay: jest.fn().mockResolvedValue(undefined),
    reserveWorkspaceMail: jest.fn().mockResolvedValue(undefined),
    releaseWorkspaceMail: jest.fn().mockResolvedValue(undefined),
  };
  const service = new MailService({ get: (key: string) => (ENV as Record<string, string>)[key] } as unknown as ConfigService, senders as unknown as EmailSenderService, prisma as never, null);
  return { service, created, senders };
}

beforeAll(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
});
afterAll(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});
beforeEach(() => {
  transport.verify.mockReset().mockResolvedValue(true);
  transport.sendMail.mockReset().mockResolvedValue({ messageId: '<m1@ses>', response: '250 Ok 0109019a1b2c3d4e-relay-0001', rejected: [] });
  (nodemailer.createTransport as jest.Mock).mockReset().mockReturnValue(transport);
});

describe('relay mail with no outbox row', () => {
  it('writes exactly one system row, as the workspace mail, with its sender, template and provider id', async () => {
    const { service, created } = setup();
    await service.sendTenantMail('co-1', message, { template: 'dunning' });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      kind: 'business',
      template: 'dunning',
      recipient: 'buyer@acme.test',
      subject: 'Payment reminder: INV-7',
      companyId: 'co-1',
      fromEmail: 'no-reply@softdigitconsulting.com',
      fromName: 'Ramraj Cotton via SoftdigitIMS',
      replyTo: 'shop@ramraj.test',
      status: 'SENT',
      sensitive: false,
      providerMessageId: '0109019a1b2c3d4e-relay-0001',
    });
    // Dunning may keep its text.
    expect(created[0].bodyHtml).toBe('<p>Please pay INV-7</p>');
  });

  it('keeps no text of a team invitation: its link accepts the invitation', async () => {
    const { service, created } = setup();
    await service.sendTenantMailOrPlatform('co-1', { ...message, subject: 'Join Ramraj Cotton', html: '<a href="https://app.test/accept?token=secret">Accept</a>' }, { template: 'user_invite' });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ kind: 'business', template: 'user_invite', bodyHtml: null, subject: 'Join Ramraj Cotton' });
    expect(JSON.stringify(created[0])).not.toContain('secret');
  });

  it('keeps no text when the caller names no template', async () => {
    const { service, created } = setup();
    await service.sendTenantMail('co-1', message);
    expect(created[0]).toMatchObject({ kind: 'business', template: null, bodyHtml: null, status: 'SENT' });
  });

  it('logs a failed send with its reason, and the error says who it was going out as', async () => {
    const { service, created, senders } = setup();
    transport.sendMail.mockRejectedValue(new Error('connect ECONNRESET'));
    const error = await service.sendTenantMail('co-1', message, { template: 'dunning' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(senders.releaseRelay).toHaveBeenCalledWith(relay, 1);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ status: 'FAILED', failureCode: 'TRANSIENT', lastError: 'connect ECONNRESET', sentAt: null, fromName: 'Ramraj Cotton via SoftdigitIMS' });
    expect(mailSenderOf(error)).toEqual({ sentVia: 'relay', fromEmail: 'no-reply@softdigitconsulting.com', fromName: 'Ramraj Cotton via SoftdigitIMS', replyTo: 'shop@ramraj.test' });
  });

  it('logs an address that bounced as suppressed, without sending', async () => {
    const { service, created } = setup({ suppressed: 'BOUNCE' });
    await expect(service.sendTenantMail('co-1', message, { template: 'dunning' })).rejects.toThrow(/no longer receives/);
    expect(transport.sendMail).not.toHaveBeenCalled();
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ status: 'SUPPRESSED', failureCode: 'SUPPRESSED' });
  });

  it('logs a send the daily cap refused', async () => {
    const { service, created, senders } = setup();
    senders.reserveRelay.mockRejectedValue(new MailRefusedError('CAP_REACHED', 'Daily limit reached'));
    await expect(service.sendTenantMail('co-1', message, { template: 'dunning' })).rejects.toThrow('Daily limit reached');
    expect(created[0]).toMatchObject({ status: 'FAILED', failureCode: 'CAP_REACHED' });
  });
});

describe('relay mail whose outbox row records it', () => {
  it('writes no system row when sent', async () => {
    const { service, created } = setup();
    const result = await service.sendTenantMail('co-1', message, { outboxLogged: true });
    expect(result).toMatchObject({ sentVia: 'relay', from: 'no-reply@softdigitconsulting.com', fromName: 'Ramraj Cotton via SoftdigitIMS', replyTo: 'shop@ramraj.test' });
    expect(created).toHaveLength(0);
  });

  it('writes no system row when it fails, and the error still carries the sender for the outbox', async () => {
    const { service, created } = setup();
    transport.sendMail.mockRejectedValue(new Error('connect ECONNRESET'));
    const error = await service.sendTenantMail('co-1', message, { outboxLogged: true }).catch((e: unknown) => e);
    expect(created).toHaveLength(0);
    expect(mailSenderOf(error)?.sentVia).toBe('relay');
  });
});

describe('workspace mail from its own address', () => {
  it('is not the platform address, so it writes no system row', async () => {
    const { service, created } = setup({ sender: workspace });
    await service.sendTenantMail('co-1', message, { template: 'dunning' });
    expect(created).toHaveLength(0);
  });

  it('still says who a failed send was going out as', async () => {
    const { service } = setup({ sender: workspace });
    transport.sendMail.mockRejectedValue(new Error('connect ECONNRESET'));
    const error = await service.sendTenantMail('co-1', message).catch((e: unknown) => e);
    expect(mailSenderOf(error)).toMatchObject({ sentVia: 'workspace', fromEmail: 'ramraj@mail.softdigitconsulting.com', replyTo: 'owner@ramraj.test' });
  });
});

describe('platform mail in the system log', () => {
  it("keeps the caller's kind even for an alert about a workspace, and records the template and sender", async () => {
    const { service, created } = setup();
    await service.sendPlatformMail({ to: 'ops@softdigit.test', subject: 'Queue stuck', text: 't', html: '<p>t</p>', kind: 'internal', companyId: 'co-1', template: 'operator_alert', fromName: 'SoftdigitIMS Platform' });
    expect(created[0]).toMatchObject({
      kind: 'internal',
      template: 'operator_alert',
      companyId: 'co-1',
      fromEmail: 'no-reply@softdigitconsulting.com',
      fromName: 'SoftdigitIMS Platform',
      replyTo: 'office@softdigitconsulting.com',
      bodyHtml: '<p>t</p>',
    });
  });

  it('records the sender of a platform mail that failed', async () => {
    const { service, created } = setup();
    transport.sendMail.mockRejectedValue(new Error('connect ECONNRESET'));
    await expect(service.sendPlatformMail({ to: 'a@b.test', subject: 's', text: 't', html: '<p>t</p>', template: 'account_notice' })).rejects.toThrow();
    expect(created[0]).toMatchObject({ status: 'FAILED', fromEmail: 'no-reply@softdigitconsulting.com', fromName: 'SoftdigitIMS', replyTo: 'office@softdigitconsulting.com' });
  });

  it('keeps no text of a sign-in code, whatever else', async () => {
    const { service, created } = setup();
    await service.sendPlatformMail({ to: 'a@b.test', subject: 'Your code 482913', text: '482913', html: '<p>482913</p>', sensitive: true, template: 'signup_code' });
    expect(created[0]).toMatchObject({ template: 'signup_code', bodyHtml: null, subject: 'Your code ••••' });
  });
});
