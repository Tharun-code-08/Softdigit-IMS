import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import type { EmailSenderService } from '../../modules/email-senders/email-sender.service';
import { NO_VERIFIED_SENDER_MESSAGE } from '../../modules/email-senders/email-sender.constants';
import * as publicHost from '../utils/public-host';
import { MailService, cleanDisplayName } from './mail.service';
import { DEFAULT_PLATFORM_FROM, isMailboxAddress, mailFromProblem } from './platform-sender';

jest.mock('nodemailer');

/**
 * The product's own mail goes through a provider whose SMTP login is not an address (Amazon
 * SES): the sender must come from MAIL_FROM or the no-reply default, never from the login.
 * Team invitations fall back to that sender when a workspace has not connected its own.
 */
const SES = { SMTP_HOST: 'email-smtp.ap-south-1.amazonaws.com', SMTP_USER: 'AKIAEXAMPLEKEY', SMTP_PASS: 'secret' };
const ENV_KEYS = ['MAIL_TRANSPORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM', 'MAIL_REPLY_TO', 'MAIL_BCC'];
const message = { to: 'new.person@example.com', subject: 'Join us', text: 'Hello', html: '<p>Hello</p>', template: 'account_notice' as const };
const tenantSender = {
  senderId: 'sender-1', fromEmail: 'sales@acme.test', fromName: 'Acme Sales', replyTo: 'sales@acme.test',
  mode: 'tenant_smtp' as const, senderEmail: 'sales@acme.test', displayName: 'Acme Sales',
  smtp: { host: 'smtp.acme.test', port: 587, secure: false, user: 'sales@acme.test', password: 'pw' },
};

let savedEnv: Record<string, string | undefined>;
const transport = { verify: jest.fn(), sendMail: jest.fn() };

function buildService(env: Record<string, string>, senders?: Partial<EmailSenderService>): MailService {
  const config = { get: (key: string) => env[key] } as unknown as ConfigService;
  return new MailService(config, (senders ?? null) as EmailSenderService | null);
}
const sentMail = () => transport.sendMail.mock.calls[0][0] as { from: string; replyTo: string; envelope?: { from: string } };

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
  jest.restoreAllMocks();
  transport.verify.mockReset().mockResolvedValue(true);
  transport.sendMail.mockReset().mockResolvedValue({ messageId: '<m1@ses>', rejected: [] });
  (nodemailer.createTransport as jest.Mock).mockReset().mockReturnValue(transport);
});

describe('platform sender address', () => {
  it('sends from MAIL_FROM with replies to MAIL_REPLY_TO when the SMTP login is an access key', async () => {
    const service = buildService({ ...SES, MAIL_FROM: 'no-reply@softdigitconsulting.com', MAIL_REPLY_TO: 'office@softdigitconsulting.com' });
    const result = await service.sendPlatformMail(message);
    expect(sentMail().from).toBe('"SoftdigitIMS" <no-reply@softdigitconsulting.com>');
    expect(sentMail().replyTo).toBe('office@softdigitconsulting.com');
    // The login is not an address, so it must not become the envelope sender either.
    expect(sentMail().envelope).toBeUndefined();
    expect(result).toMatchObject({ from: 'no-reply@softdigitconsulting.com', replyTo: 'office@softdigitconsulting.com' });
  });

  it('never uses an access-key login as the sender: falls back to the no-reply default', async () => {
    const service = buildService(SES);
    await service.sendPlatformMail(message);
    expect(sentMail().from).toBe(`"SoftdigitIMS" <${DEFAULT_PLATFORM_FROM}>`);
    expect(sentMail().from).not.toContain(SES.SMTP_USER);
  });

  it('still sends from the mailbox login when MAIL_FROM is unset (Zoho)', async () => {
    const service = buildService({ SMTP_HOST: 'smtp.zoho.in', SMTP_USER: 'office@softdigitconsulting.com', SMTP_PASS: 'pw' });
    await service.sendPlatformMail(message);
    expect(sentMail().from).toBe('"SoftdigitIMS" <office@softdigitconsulting.com>');
    expect(sentMail().envelope?.from).toBe('office@softdigitconsulting.com');
  });

  it('lets a caller choose where replies go', async () => {
    const service = buildService({ ...SES, MAIL_FROM: 'no-reply@softdigitconsulting.com', MAIL_REPLY_TO: 'office@softdigitconsulting.com' });
    await service.sendPlatformMail({ ...message, replyTo: 'owner@acme.test' });
    expect(sentMail().replyTo).toBe('owner@acme.test');
  });
});

describe('platform copy (MAIL_BCC)', () => {
  const env = { ...SES, MAIL_FROM: 'no-reply@softdigitconsulting.com', MAIL_BCC: 'copies@softdigitconsulting.com' };
  const sentBcc = () => (transport.sendMail.mock.calls[0][0] as { bcc?: string }).bcc;

  it('copies ordinary platform mail', async () => {
    await buildService(env).sendPlatformMail(message);
    expect(sentBcc()).toBe('copies@softdigitconsulting.com');
  });

  it('never copies codes, reset links and other sensitive mail', async () => {
    const result = await buildService(env).sendPlatformMail({ ...message, sensitive: true });
    expect(sentBcc()).toBeUndefined();
    expect(result.bcc).toBeUndefined();
    expect(transport.sendMail.mock.calls[0][0]).not.toHaveProperty('sensitive');
  });

  it("never copies a workspace's mail sent over its own server", async () => {
    const service = buildService(env);
    jest.spyOn(service as unknown as { getSenderTransport: () => Promise<unknown> }, 'getSenderTransport').mockResolvedValue(transport);
    jest.spyOn(publicHost, 'assertPublicSmtpTarget').mockResolvedValue(undefined);
    await service.sendViaSmtp(tenantSender.smtp, { ...message, fromEmail: tenantSender.fromEmail });
    expect(sentBcc()).toBeUndefined();
  });
});

describe('sendTenantMailOrPlatform (team invitations)', () => {
  const env = { ...SES, MAIL_FROM: 'no-reply@softdigitconsulting.com', MAIL_REPLY_TO: 'office@softdigitconsulting.com' };
  const relay = { mode: 'platform_relay' as const, companyId: 'company-1', fromName: 'Acme', replyTo: 'shop@acme.test', dailyCap: 25 };
  const resolving = (resolved: unknown) => ({ resolveBusinessSender: jest.fn().mockResolvedValue(resolved), reserveRelay: jest.fn(), releaseRelay: jest.fn() });

  it("uses the workspace's own sender when it has one", async () => {
    const service = buildService(env, resolving(tenantSender));
    const viaSmtp = jest.spyOn(service, 'sendViaSmtp').mockResolvedValue({ messageId: 'm', to: message.to, from: tenantSender.fromEmail, replyTo: tenantSender.replyTo });
    await service.sendTenantMailOrPlatform('company-1', { ...message, fromName: 'Acme', platformReplyTo: 'owner@acme.test' });
    expect(viaSmtp).toHaveBeenCalledWith(tenantSender.smtp, expect.objectContaining({ fromEmail: 'sales@acme.test', replyTo: 'sales@acme.test', fromName: 'Acme', senderId: 'sender-1' }));
    expect(viaSmtp.mock.calls[0][1]).not.toHaveProperty('platformReplyTo');
    expect(transport.sendMail).not.toHaveBeenCalled();
  });

  it('falls back to no-reply under the workspace name, with replies to the inviter', async () => {
    const service = buildService(env, resolving(relay));
    const result = await service.sendTenantMailOrPlatform('company-1', { ...message, fromName: 'Acme', platformReplyTo: 'owner@acme.test' });
    expect(sentMail().from).toBe('"Acme via SoftdigitIMS" <no-reply@softdigitconsulting.com>');
    expect(sentMail().replyTo).toBe('owner@acme.test');
    expect(result.from).toBe('no-reply@softdigitconsulting.com');
    expect(result.sentVia).toBe('relay');
  });

  it("replies go to the shop's own email when the inviter has no usable address", async () => {
    const service = buildService(env, resolving(relay));
    await service.sendTenantMailOrPlatform('company-1', { ...message, fromName: 'Acme', platformReplyTo: 'not-an-address' });
    expect(sentMail().replyTo).toBe('shop@acme.test');
  });

  it('does not hide a broken workspace sender behind the fallback', async () => {
    const service = buildService(env, resolving(tenantSender));
    jest.spyOn(service, 'sendViaSmtp').mockRejectedValue(new Error('Invalid login: 535 Authentication failed'));
    await expect(service.sendTenantMailOrPlatform('company-1', message)).rejects.toThrow(/Authentication failed/);
    expect(transport.sendMail).not.toHaveBeenCalled();
  });

  it('does not treat a lookup failure as "no sender"', async () => {
    const service = buildService(env, { resolveBusinessSender: jest.fn().mockRejectedValue(new Error('database unavailable')) });
    await expect(service.sendTenantMailOrPlatform('company-1', message)).rejects.toThrow('database unavailable');
    expect(transport.sendMail).not.toHaveBeenCalled();
  });

  it('says to set up a sender when neither the workspace nor the platform can send', async () => {
    const service = buildService({}, resolving(relay));
    await expect(service.sendTenantMailOrPlatform('company-1', message)).rejects.toThrow(NO_VERIFIED_SENDER_MESSAGE);
  });

  it('is refused for a workspace whose platform-address sending is paused', async () => {
    const service = buildService(env, { resolveBusinessSender: jest.fn().mockRejectedValue(new BadRequestException('Sending from the SoftdigitIMS address is paused for your workspace.')) });
    await expect(service.sendTenantMailOrPlatform('company-1', message)).rejects.toThrow(/paused/);
    expect(transport.sendMail).not.toHaveBeenCalled();
  });
});

describe('display names', () => {
  it('cannot break out of the quotes, add an address or add a header', () => {
    expect(cleanDisplayName('Acme "Traders" <ceo@bank.test>')).toBe('Acme Traders ceo bank.test');
    expect(cleanDisplayName('Acme\r\nBcc: x@y.test')).toBe('Acme Bcc: x y.test');
    expect(cleanDisplayName('  Ramraj   Cotton  ')).toBe('Ramraj Cotton');
    expect(cleanDisplayName(undefined)).toBe('');
    expect(cleanDisplayName('x'.repeat(200))).toHaveLength(80);
  });

  it('is applied to every sender name the platform puts on its own address', async () => {
    const service = buildService({ ...SES, MAIL_FROM: 'no-reply@softdigitconsulting.com' });
    await service.sendPlatformMail({ ...message, fromName: 'Evil" <a@b.test>' });
    expect(sentMail().from).toBe('"Evil a b.test" <no-reply@softdigitconsulting.com>');
  });
});

describe('mailFromProblem', () => {
  const production = { NODE_ENV: 'production', ...SES };

  it('refuses production with an access-key login and no MAIL_FROM', () => {
    expect(mailFromProblem(production)).toMatch(/MAIL_FROM is required/);
    expect(mailFromProblem({ ...production, MAIL_FROM: '  ' })).toMatch(/MAIL_FROM is required/);
  });

  it('accepts production once MAIL_FROM is set, or when the login is a mailbox', () => {
    expect(mailFromProblem({ ...production, MAIL_FROM: 'no-reply@softdigitconsulting.com' })).toBeNull();
    expect(mailFromProblem({ NODE_ENV: 'production', SMTP_HOST: 'smtp.zoho.in', SMTP_USER: 'office@softdigitconsulting.com' })).toBeNull();
  });

  it('does not apply without SMTP, or outside production', () => {
    expect(mailFromProblem({ NODE_ENV: 'production' })).toBeNull();
    expect(mailFromProblem({ ...production, NODE_ENV: 'development' })).toBeNull();
  });

  it('tells a mailbox from an access key', () => {
    expect(isMailboxAddress('office@softdigitconsulting.com')).toBe(true);
    expect(isMailboxAddress('AKIAEXAMPLEKEY')).toBe(false);
    expect(isMailboxAddress(undefined)).toBe(false);
  });
});
