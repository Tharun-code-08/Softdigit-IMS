import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import type { EmailSenderService } from '../../modules/email-senders/email-sender.service';
import type { ResolvedWorkspaceAddressSender } from '../../modules/email-senders/email-sender.constants';
import { MailService, providerMessageIdOf } from './mail.service';

jest.mock('nodemailer');

/**
 * Mail plan slice 2: workspace mail from the workspace's Softdigit address goes through the
 * platform's own provider, under the workspace's name, counted against its daily cap.
 */
const ENV_KEYS = ['MAIL_TRANSPORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM', 'MAIL_REPLY_TO', 'MAIL_BCC', 'SES_CONFIGURATION_SET'];
const SES = { SMTP_HOST: 'email-smtp.ap-south-1.amazonaws.com', SMTP_USER: 'AKIAEXAMPLEKEY', SMTP_PASS: 'secret', MAIL_FROM: 'no-reply@softdigitconsulting.com', MAIL_REPLY_TO: 'office@softdigitconsulting.com', MAIL_BCC: 'office@softdigitconsulting.com' };
const workspace: ResolvedWorkspaceAddressSender = {
  mode: 'workspace_address', senderId: 'addr-1', companyId: 'co-1', fromEmail: 'ramraj@mail.softdigitconsulting.com', fromName: 'Ramraj Cotton',
  replyTo: 'owner@ramraj.test', senderEmail: 'ramraj@mail.softdigitconsulting.com', displayName: 'Ramraj Cotton', dailyCap: 200,
};
const message = { to: 'buyer@acme.test', subject: 'Quotation SQ-7', text: 'Hello', html: '<p>Hello</p>' };

let savedEnv: Record<string, string | undefined>;
const transport = { verify: jest.fn(), sendMail: jest.fn() };
const senders = () => ({
  resolveTenantSender: jest.fn().mockResolvedValue(workspace),
  resolveWorkspaceSender: jest.fn().mockResolvedValue(workspace),
  reserveWorkspaceMail: jest.fn().mockResolvedValue(undefined),
  releaseWorkspaceMail: jest.fn().mockResolvedValue(undefined),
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
    expect(fake.resolveWorkspaceSender).toHaveBeenCalledWith('co-1');
    expect(fake.reserveWorkspaceMail).toHaveBeenCalledWith(workspace, 1);
    expect(sent().from).toBe('"Ramraj Cotton" <ramraj@mail.softdigitconsulting.com>');
  });

  it('leaves the capture sink as it was for a workspace without an address', async () => {
    const fake = senders();
    fake.resolveWorkspaceSender.mockResolvedValue(null);
    const { service } = build({ MAIL_TRANSPORT: 'json' }, fake);
    await service.sendTenantMail('co-1', message);
    expect(fake.reserveWorkspaceMail).not.toHaveBeenCalled();
    expect(sent().from).toContain('no-reply@softdigitconsulting.com');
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

  it('tags the platform\'s own mail as such', async () => {
    const { service } = build(tracked);
    await service.sendPlatformMail(message);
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
