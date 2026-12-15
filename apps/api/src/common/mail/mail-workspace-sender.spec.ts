import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import type { EmailSenderService } from '../../modules/email-senders/email-sender.service';
import type { ResolvedDomainSender, ResolvedRelaySender, ResolvedWorkspaceAddressSender } from '../../modules/email-senders/email-sender.constants';
import { MailService, providerMessageIdOf } from './mail.service';

jest.mock('nodemailer');

/**
 * Mail plan slice 2: workspace mail from the workspace's Softdigit address goes through the
 * platform's own provider, under the workspace's name, counted against its daily cap.
 */
const ENV_KEYS = ['MAIL_TRANSPORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM', 'MAIL_REPLY_TO', 'MAIL_BCC', 'SES_CONFIGURATION_SET', 'SES_BUSINESS_CONFIGURATION_SET'];
const SES = { SMTP_HOST: 'email-smtp.ap-south-1.amazonaws.com', SMTP_USER: 'AKIAEXAMPLEKEY', SMTP_PASS: 'secret', MAIL_FROM: 'no-reply@softdigitconsulting.com', MAIL_REPLY_TO: 'office@softdigitconsulting.com', MAIL_BCC: 'office@softdigitconsulting.com' };
const workspace: ResolvedWorkspaceAddressSender = {
  mode: 'workspace_address', senderId: 'addr-1', companyId: 'co-1', fromEmail: 'ramraj@mail.softdigitconsulting.com', fromName: 'Ramraj Cotton',
  replyTo: 'owner@ramraj.test', senderEmail: 'ramraj@mail.softdigitconsulting.com', displayName: 'Ramraj Cotton', dailyCap: 200,
};
const relay: ResolvedRelaySender = { mode: 'platform_relay', companyId: 'co-1', fromName: 'Ramraj Cotton', replyTo: 'shop@ramraj.test', dailyCap: 25 };
const message = { to: 'buyer@acme.test', subject: 'Quotation SQ-7', text: 'Hello', html: '<p>Hello</p>' };

let savedEnv: Record<string, string | undefined>;
const transport = { verify: jest.fn(), sendMail: jest.fn() };
const senders = () => ({
  resolveBusinessSender: jest.fn().mockResolvedValue(workspace as unknown),
  reserveWorkspaceMail: jest.fn().mockResolvedValue(undefined),
  releaseWorkspaceMail: jest.fn().mockResolvedValue(undefined),
  reserveRelay: jest.fn().mockResolvedValue(undefined),
  releaseRelay: jest.fn().mockResolvedValue(undefined),
});
const build = (env: Record<string, string>, fake = senders()) => ({
  service: new MailService({ get: (key: string) => env[key] } as unknown as ConfigService, fake as unknown as EmailSenderService),
  fake,
});
const sent = () => transport.sendMail.mock.calls[0][0] as { from: string; replyTo: string; bcc?: string; envelope?: unknown };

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
  transport.sendMail.mockReset().mockResolvedValue({ messageId: '<m1@ses>', rejected: [] });
  (nodemailer.createTransport as jest.Mock).mockReset().mockReturnValue(transport);
});

describe('workspace mail from a Softdigit address', () => {
  it('goes through the platform provider from the workspace address, with replies to the workspace', async () => {
    const { service } = build(SES);
    const result = await service.sendTenantMail('co-1', message);
    expect(nodemailer.createTransport).toHaveBeenCalledWith(expect.objectContaining({ host: SES.SMTP_HOST }));
    expect(sent().from).toBe('"Ramraj Cotton" <ramraj@mail.softdigitconsulting.com>');
    expect(sent().replyTo).toBe('owner@ramraj.test');
    expect(sent().envelope).toBeUndefined();
    expect(result).toMatchObject({ from: 'ramraj@mail.softdigitconsulting.com', replyTo: 'owner@ramraj.test' });
  });

  it("never copies a workspace's mail to the platform's BCC address", async () => {
    const { service } = build(SES);
    await service.sendTenantMail('co-1', message);
    expect(sent().bcc).toBeUndefined();
    await service.sendTenantMail('co-1', { ...message, bcc: 'accounts@ramraj.test' });
    expect((transport.sendMail.mock.calls[1][0] as { bcc?: string }).bcc).toBe('accounts@ramraj.test');
  });

  it('counts every recipient against the daily cap before sending', async () => {
    const { service, fake } = build(SES);
    await service.sendTenantMail('co-1', { ...message, cc: ['a@acme.test', 'b@acme.test'], bcc: 'c@acme.test' });
    expect(fake.reserveWorkspaceMail).toHaveBeenCalledWith(workspace, 4);
    expect(fake.releaseWorkspaceMail).not.toHaveBeenCalled();
  });

  it('does not send once the cap refuses', async () => {
    const fake = senders();
    fake.reserveWorkspaceMail.mockRejectedValue(new Error("today's limit of 200 emails"));
    const { service } = build(SES, fake);
    await expect(service.sendTenantMail('co-1', message)).rejects.toThrow(/today's limit/);
    expect(transport.sendMail).not.toHaveBeenCalled();
  });

  it('gives the count back when the send fails', async () => {
    transport.sendMail.mockRejectedValue(new Error('554 Message rejected'));
    const { service, fake } = build(SES);
    await expect(service.sendTenantMail('co-1', message)).rejects.toThrow('554 Message rejected');
    expect(fake.releaseWorkspaceMail).toHaveBeenCalledWith(workspace, 1);
  });

  it('is what a team invitation uses too, in place of the no-reply fallback', async () => {
    const { service } = build(SES);
    await service.sendTenantMailOrPlatform('co-1', { ...message, fromName: 'Ramraj Cotton', platformReplyTo: 'inviter@ramraj.test' });
    expect(sent().from).toBe('"Ramraj Cotton" <ramraj@mail.softdigitconsulting.com>');
    expect(sent().replyTo).toBe('owner@ramraj.test');
  });

  it('is honoured by the capture sink, so tests see the sender and the cap production would use', async () => {
    const { service, fake } = build({ MAIL_TRANSPORT: 'json' });
    (nodemailer.createTransport as jest.Mock).mockReturnValue(transport);
    await service.sendTenantMail('co-1', message);
    expect(fake.resolveBusinessSender).toHaveBeenCalledWith('co-1');
    expect(fake.reserveWorkspaceMail).toHaveBeenCalledWith(workspace, 1);
    expect(sent().from).toBe('"Ramraj Cotton" <ramraj@mail.softdigitconsulting.com>');
  });

  it('says how a send went out', async () => {
    const { service } = build(SES);
    expect((await service.sendTenantMail('co-1', message)).sentVia).toBe('workspace');
  });
});

describe('business mail from the workspace\'s own verified domain', () => {
  const domain: ResolvedDomainSender = {
    mode: 'own_domain', senderId: 'i-1', companyId: 'co-1', fromEmail: 'sales@acme.in', fromName: 'Acme Sales',
    replyTo: 'sales@acme.in', senderEmail: 'sales@acme.in', displayName: 'Acme Sales', dailyCap: 200,
  };
  const withDomain = (env: Record<string, string>) => {
    const fake = senders();
    fake.resolveBusinessSender.mockResolvedValue(domain);
    return build(env, fake);
  };

  it('goes from the workspace\'s own address, through the platform provider', async () => {
    const { service } = withDomain(SES);
    const result = await service.sendTenantMail('co-1', message);
    expect(nodemailer.createTransport).toHaveBeenCalledWith(expect.objectContaining({ host: SES.SMTP_HOST }));
    expect(sent().from).toBe('"Acme Sales" <sales@acme.in>');
    expect(sent().replyTo).toBe('sales@acme.in');
    expect(result).toMatchObject({ from: 'sales@acme.in', sentVia: 'own_domain' });
  });

  it('is described to the composer as the workspace\'s own address, not the platform\'s', async () => {
    const { service } = withDomain(SES);
    await expect(service.describeBusinessSender('co-1')).resolves.toEqual({ mode: 'own_domain', fromName: 'Acme Sales', fromEmail: 'sales@acme.in', replyTo: 'sales@acme.in' });
  });

  it("is never copied to the platform's BCC address, and counts its recipients against the daily cap", async () => {
    const { service, fake } = withDomain(SES);
    await service.sendTenantMail('co-1', { ...message, cc: 'b@acme.test' });
    expect(sent().bcc).toBeUndefined();
    expect(fake.reserveWorkspaceMail).toHaveBeenCalledWith(domain, 2);
    expect(fake.reserveRelay).not.toHaveBeenCalled();
  });

  it('gives the count back when the send fails, and does not send when the cap refuses', async () => {
    transport.sendMail.mockRejectedValueOnce(new Error('554 Message rejected'));
    const failing = withDomain(SES);
    await expect(failing.service.sendTenantMail('co-1', message)).rejects.toThrow('554');
    expect(failing.fake.releaseWorkspaceMail).toHaveBeenCalledWith(domain, 1);

    transport.sendMail.mockClear();
    const refused = withDomain(SES);
    refused.fake.reserveWorkspaceMail.mockRejectedValue(new Error("today's limit of 200 emails"));
    await expect(refused.service.sendTenantMail('co-1', message)).rejects.toThrow(/today's limit/);
    expect(transport.sendMail).not.toHaveBeenCalled();
  });

  it("is tagged as the workspace's own domain mail, so its bounces count toward the workspace's health and its own list", async () => {
    const { service } = withDomain({ ...SES, SES_CONFIGURATION_SET: 'softdigit-events', SES_BUSINESS_CONFIGURATION_SET: 'softdigit-business' });
    await service.sendTenantMail('co-1', message);
    expect((transport.sendMail.mock.calls[0][0] as { headers?: Record<string, string> }).headers).toEqual({
      'X-SES-CONFIGURATION-SET': 'softdigit-business',
      'X-SES-MESSAGE-TAGS': 'kind=domain, company=co-1',
    });
  });

  it('goes through the capture sink with the own-domain sender, so tests see what production would send', async () => {
    const { service } = withDomain({ MAIL_TRANSPORT: 'json' });
    (nodemailer.createTransport as jest.Mock).mockReturnValue(transport);
    const result = await service.sendTenantMail('co-1', message);
    expect(sent().from).toBe('"Acme Sales" <sales@acme.in>');
    expect(result.sentVia).toBe('own_domain');
  });
});

describe('business mail from the platform address (the relay)', () => {
  const withRelay = (env: Record<string, string>) => {
    const fake = senders();
    fake.resolveBusinessSender.mockResolvedValue(relay);
    return build(env, fake);
  };

  it('goes as "<Business> via SoftdigitIMS" from the platform address, with replies to the business', async () => {
    const { service } = withRelay(SES);
    const result = await service.sendTenantMail('co-1', message);
    expect(sent().from).toBe('"Ramraj Cotton via SoftdigitIMS" <no-reply@softdigitconsulting.com>');
    expect(sent().replyTo).toBe('shop@ramraj.test');
    expect(result).toMatchObject({ from: 'no-reply@softdigitconsulting.com', replyTo: 'shop@ramraj.test', sentVia: 'relay' });
  });

  it("is never copied to the platform's BCC address, and counts its recipients against the relay cap", async () => {
    const { service, fake } = withRelay(SES);
    await service.sendTenantMail('co-1', { ...message, cc: 'b@acme.test' });
    expect(sent().bcc).toBeUndefined();
    expect(fake.reserveRelay).toHaveBeenCalledWith(relay, 2);
    expect(fake.reserveWorkspaceMail).not.toHaveBeenCalled();
  });

  it('gives the count back when the send fails, and does not send when the cap refuses', async () => {
    transport.sendMail.mockRejectedValueOnce(new Error('554 Message rejected'));
    const failing = withRelay(SES);
    await expect(failing.service.sendTenantMail('co-1', message)).rejects.toThrow('554');
    expect(failing.fake.releaseRelay).toHaveBeenCalledWith(relay, 1);

    transport.sendMail.mockClear();
    const refused = withRelay(SES);
    refused.fake.reserveRelay.mockRejectedValue(new Error("today's limit of 25 emails"));
    await expect(refused.service.sendTenantMail('co-1', message)).rejects.toThrow(/today's limit/);
    expect(transport.sendMail).not.toHaveBeenCalled();
    expect(refused.fake.releaseRelay).not.toHaveBeenCalled();
  });

  it('cannot put anything but a name in the sender name', async () => {
    const fake = senders();
    fake.resolveBusinessSender.mockResolvedValue({ ...relay, fromName: 'Evil" <ceo@bank.test>\r\nBcc: x@y.test' });
    const { service } = build(SES, fake);
    await service.sendTenantMail('co-1', message);
    expect(sent().from).toBe('"Evil ceo bank.test Bcc: x y.test via SoftdigitIMS" <no-reply@softdigitconsulting.com>');
  });

  it('is not sent when the mail provider is not set up', async () => {
    const { service } = withRelay({});
    await expect(service.sendTenantMail('co-1', message)).rejects.toThrow(/verify a sender/);
    expect(transport.sendMail).not.toHaveBeenCalled();
  });

  it('is tagged as the workspace\'s own mail so a customer\'s bounce counts toward its health, not the platform list', async () => {
    const { service } = withRelay({ ...SES, SES_CONFIGURATION_SET: 'softdigit-events' });
    await service.sendTenantMail('co-1', message);
    expect((transport.sendMail.mock.calls[0][0] as { headers?: Record<string, string> }).headers?.['X-SES-MESSAGE-TAGS']).toBe('kind=business, company=co-1');
  });

  it('goes through the capture sink with the relay sender, so tests see what production would send', async () => {
    const { service } = withRelay({ MAIL_TRANSPORT: 'json' });
    (nodemailer.createTransport as jest.Mock).mockReturnValue(transport);
    const result = await service.sendTenantMail('co-1', message);
    expect(sent().from).toContain('"Ramraj Cotton via SoftdigitIMS" <');
    expect(result.sentVia).toBe('relay');
  });
});

describe('delivery tracking', () => {
  const tracked = { ...SES, SES_CONFIGURATION_SET: 'softdigit-events' };
  const headers = () => (transport.sendMail.mock.calls[0][0] as { headers?: Record<string, string> }).headers;

  it('names the configuration set and tags workspace mail with its company', async () => {
    const { service } = build(tracked);
    await service.sendTenantMail('co-1', message);
    expect(headers()).toEqual({ 'X-SES-CONFIGURATION-SET': 'softdigit-events', 'X-SES-MESSAGE-TAGS': 'kind=workspace, company=co-1' });
  });

  it("sends a workspace's mail through the workspace configuration set when there is one, and the platform's through the platform's", async () => {
    const both = { ...tracked, SES_BUSINESS_CONFIGURATION_SET: 'softdigit-business' };
    const business = build(both);
    await business.service.sendTenantMail('co-1', message);
    expect(headers()).toEqual({ 'X-SES-CONFIGURATION-SET': 'softdigit-business', 'X-SES-MESSAGE-TAGS': 'kind=workspace, company=co-1' });
    transport.sendMail.mockClear();
    await build(both).service.sendPlatformMail({ ...message, template: 'account_notice' });
    expect(headers()).toEqual({ 'X-SES-CONFIGURATION-SET': 'softdigit-events', 'X-SES-MESSAGE-TAGS': 'kind=platform' });
    transport.sendMail.mockClear();
    await build(both).service.sendPlatformMail({ ...message, template: 'operator_alert', kind: 'internal' });
    expect(headers()).toEqual({ 'X-SES-CONFIGURATION-SET': 'softdigit-events', 'X-SES-MESSAGE-TAGS': 'kind=internal' });
  });

  it('keeps using the platform configuration set for a workspace until the workspace one is configured', async () => {
    const { service } = build(tracked);
    await service.sendTenantMail('co-1', message);
    expect(headers()?.['X-SES-CONFIGURATION-SET']).toBe('softdigit-events');
  });

  it('tags the platform\'s own mail as such', async () => {
    const { service } = build(tracked);
    await service.sendPlatformMail({ ...message, template: 'account_notice' });
    expect(headers()).toEqual({ 'X-SES-CONFIGURATION-SET': 'softdigit-events', 'X-SES-MESSAGE-TAGS': 'kind=platform' });
  });

  it('adds nothing when tracking is not set up', async () => {
    const { service } = build(SES);
    await service.sendTenantMail('co-1', message);
    expect(headers()).toBeUndefined();
  });

  it('never sends the provider headers to a workspace\'s own mail server', async () => {
    const { service } = build(tracked);
    await service.sendMail({ ...message, transport: transport as never, fromEmail: 'sales@ramraj.test', tags: { company: 'co-1' } });
    expect(headers()).toBeUndefined();
  });

  it('keeps the id Amazon gave the message, which its events refer to', async () => {
    transport.sendMail.mockResolvedValue({ messageId: '<local@softdigit>', rejected: [], response: '250 Ok 0109018f3c2d1a4b-5e6f7a8b-9c0d-4e1f-a2b3-c4d5e6f7a8b9-000000' });
    const { service } = build(tracked);
    const result = await service.sendTenantMail('co-1', message);
    expect(result.providerMessageId).toBe('0109018f3c2d1a4b-5e6f7a8b-9c0d-4e1f-a2b3-c4d5e6f7a8b9-000000');
    expect(result.messageId).toBe('<local@softdigit>');
  });

  it('reads an id only from an acceptance line that has one', () => {
    expect(providerMessageIdOf('250 Ok 0109018f3c2d1a4b-5e6f7a8b-000000')).toBe('0109018f3c2d1a4b-5e6f7a8b-000000');
    expect(providerMessageIdOf('250 2.0.0 OK  1707200000 abc.123 - gsmtp')).toBeUndefined();
    expect(providerMessageIdOf('250 Message received')).toBeUndefined();
    expect(providerMessageIdOf(undefined)).toBeUndefined();
  });
});
