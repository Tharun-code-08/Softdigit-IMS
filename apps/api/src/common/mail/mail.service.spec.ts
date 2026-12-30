import * as publicHost from '../utils/public-host';
import { ConfigService } from '@nestjs/config';
import { noEmailAddress } from '../auth/no-email';
import { MailService, SuppressedRecipientError } from './mail.service';

// RFQ invite links are signed with SUPPLIER_PORTAL_SECRET.
process.env.SUPPLIER_PORTAL_SECRET ??= 'mail-spec-portal-secret';
process.env.JWT_SECRET ??= 'mail-spec-secret';

/**
 * Covers the MAIL_TRANSPORT=json sink used by CI/e2e: the service must report
 * itself configured and "deliver" mail without any network I/O, so flows that
 * hard-require delivery (RFQ send) can run against a disposable database.
 */
function buildService(env: Record<string, string>): MailService {
  const config = {
    get: (key: string) => env[key],
  } as unknown as ConfigService;
  return new MailService(config);
}

// Keys the service falls back to via process.env; isolate the tests from the shell.
const ENV_KEYS = ['MAIL_TRANSPORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM'];
let savedEnv: Record<string, string | undefined>;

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

describe('MailService (json transport sink)', () => {
  it('is not configured without SMTP_HOST or MAIL_TRANSPORT=json', () => {
    expect(buildService({}).isConfigured()).toBe(false);
  });

  it('sends nothing to a login that has no email', async () => {
    const mail = { to: noEmailAddress(), subject: 's', text: 't', html: 'h' };
    await expect(buildService({ MAIL_TRANSPORT: 'json' }).sendMail(mail)).rejects.toBeInstanceOf(SuppressedRecipientError);
  });

  it('is configured with SMTP_HOST alone', () => {
    expect(buildService({ SMTP_HOST: 'smtp.example.com' }).isConfigured()).toBe(true);
  });

  it('is configured with MAIL_TRANSPORT=json and no SMTP settings', () => {
    expect(buildService({ MAIL_TRANSPORT: 'json' }).isConfigured()).toBe(true);
  });

  it('sends RFQ invites through the sink without network I/O', async () => {
    const service = buildService({ MAIL_TRANSPORT: 'json' });
    const summary = await service.sendRfqInvites({
      companyId: 'company-1',
      rfqId: 'rfq-1',
      rfqNumber: 'RFQ-0001',
      rfqTitle: 'Test RFQ',
      deadline: null,
      recipients: [
        { supplierId: 's1', supplierName: 'Supplier One', email: 'one@example.com' },
        { supplierId: 's2', supplierName: 'Supplier Two', email: 'two@example.com' },
      ],
    });

    expect(summary.configured).toBe(true);
    expect(summary.sent).toBe(2);
    expect(summary.failed).toBe(0);
    expect(summary.results.every((r) => r.status === 'sent')).toBe(true);
  });

  it('skips recipients without an email address', async () => {
    const service = buildService({ MAIL_TRANSPORT: 'json' });
    const summary = await service.sendRfqInvites({
      companyId: 'company-2',
      rfqId: 'rfq-2',
      rfqNumber: 'RFQ-0002',
      rfqTitle: 'Test RFQ',
      deadline: null,
      recipients: [
        { supplierId: 's1', supplierName: 'No Email', email: '' },
        { supplierId: 's2', supplierName: 'Has Email', email: 'ok@example.com' },
      ],
    });

    expect(summary.sent).toBe(1);
    expect(summary.skipped).toBe(1);
    expect(summary.results[0].status).toBe('skipped');
  });

  it('reports skipped delivery when nothing is configured', async () => {
    const service = buildService({});
    const summary = await service.sendRfqInvites({
      companyId: 'company-3',
      rfqId: 'rfq-3',
      rfqNumber: 'RFQ-0003',
      rfqTitle: 'Test RFQ',
      deadline: null,
      recipients: [{ supplierId: 's1', supplierName: 'Supplier', email: 'x@example.com' }],
    });

    expect(summary.configured).toBe(false);
    expect(summary.sent).toBe(0);
    expect(summary.skipped).toBe(1);
  });
});

describe('extra headers of a business mail', () => {
  const headers = { 'In-Reply-To': '<a@mail.test>', References: '<a@mail.test>' };

  it.each([
    ['the Softdigit address', { mode: 'platform_relay', companyId: 'c1', fromName: 'Acme', replyTo: 'shop@acme.test', dailyCap: 25 }],
    ["the business's own mail server", { mode: 'tenant_smtp', companyId: 'c1', senderId: 's1', fromName: 'Acme', fromEmail: 'shop@acme.test', replyTo: null, smtp: { host: 'smtp.acme.test', port: 587, user: 'shop@acme.test' } }],
  ])('reach the message sent from %s', async (_way, sender) => {
    const service = buildService({ SMTP_HOST: 'smtp.example.com' });
    const send = jest.spyOn(service, 'sendMail').mockResolvedValue({ messageId: 'm1' } as never);
    const inner = service as unknown as { emailSenders: unknown; useJsonTransport: () => boolean; getSenderTransport: () => Promise<unknown>; logRelayMail: () => Promise<void> };
    inner.emailSenders = { resolveBusinessSender: async () => sender, reserveRelay: async () => undefined };
    inner.useJsonTransport = () => false;
    inner.getSenderTransport = async () => ({});
    inner.logRelayMail = async () => undefined;
    jest.spyOn(publicHost, 'assertPublicSmtpTarget').mockResolvedValue(undefined);
    await service.sendTenantMail('c1', { to: 'x@example.com', subject: 's', text: 't', html: 'h', headers, replyTo: 'acme@mail.test' });
    expect(send.mock.calls[0][0]).toMatchObject({ headers, replyTo: 'acme@mail.test' });
  });
});

describe('RFQ invites from a workspace without its own sender', () => {
  const invite = {
    companyId: 'company-9',
    rfqId: 'rfq-9',
    rfqNumber: 'RFQ-0009',
    rfqTitle: 'Test RFQ',
    deadline: null,
    recipients: [{ supplierId: 's1', supplierName: 'Supplier', email: 'x@example.com' }],
  };
  const relay = { mode: 'platform_relay', companyId: 'company-9', fromName: 'Acme', replyTo: 'shop@acme.test', dailyCap: 25 };

  function buildWith(resolved: () => Promise<unknown>, env: Record<string, string>) {
    const service = buildService(env);
    const resolve = jest.fn(resolved);
    (service as unknown as { emailSenders: unknown }).emailSenders = { resolveBusinessSender: resolve };
    const platform = jest.spyOn(service, 'sendPlatformMail').mockResolvedValue({ messageId: 'm1' } as never);
    const tenant = jest.spyOn(service, 'sendTenantMail').mockResolvedValue({ messageId: 'm2', sentVia: 'relay' } as never);
    return { service, platform, tenant, resolve };
  }

  it('sends through the same business sender as every other document, never as plain platform mail', async () => {
    const { service, platform, tenant, resolve } = buildWith(async () => relay, { SMTP_HOST: 'smtp.example.com' });
    const summary = await service.sendRfqInvites(invite);
    expect(summary.configured).toBe(true);
    expect(summary.sent).toBe(1);
    expect(resolve).toHaveBeenCalledWith('company-9');
    expect(tenant).toHaveBeenCalledTimes(1);
    expect(tenant.mock.calls[0][0]).toBe('company-9');
    expect(platform).not.toHaveBeenCalled();
  });

  it('answers once, for every supplier, when the workspace may not send (paused, cap, broken own server)', async () => {
    const { service, tenant } = buildWith(async () => { throw new Error('Sending from the SoftdigitIMS address is paused for your workspace.'); }, { SMTP_HOST: 'smtp.example.com' });
    const summary = await service.sendRfqInvites({ ...invite, recipients: [...invite.recipients, { supplierId: 's2', supplierName: 'Other', email: 'y@example.com' }] });
    expect(summary).toMatchObject({ configured: false, sent: 0, failed: 2 });
    expect(summary.results[0].error).toMatch(/paused/);
    expect(tenant).not.toHaveBeenCalled();
  });

  it('hands each invitation to the caller to send and log, and reports what it says', async () => {
    const { service, tenant } = buildWith(async () => relay, { SMTP_HOST: 'smtp.example.com' });
    const deliver = jest
      .fn()
      .mockResolvedValueOnce({ sent: true, queued: false, messageId: 'o1' })
      .mockResolvedValueOnce({ sent: false, queued: true, messageId: 'o2' })
      .mockResolvedValueOnce({ sent: false, queued: false, error: 'x@z.test no longer receives email from your workspace.' });
    const summary = await service.sendRfqInvites({
      ...invite,
      recipients: [
        { supplierId: 's1', supplierName: 'A', email: 'a@example.com' },
        { supplierId: 's2', supplierName: 'B', email: 'b@example.com' },
        { supplierId: 's3', supplierName: 'C', email: 'x@z.test' },
      ],
      deliver,
    });
    expect(tenant).not.toHaveBeenCalled();
    expect(deliver).toHaveBeenCalledTimes(3);
    expect(deliver.mock.calls[0][0]).toMatchObject({ to: 'a@example.com' });
    expect(summary).toMatchObject({ sent: 2, failed: 1 });
    expect(summary.results.map((r) => r.status)).toEqual(['sent', 'sent', 'failed']);
    // The second was accepted but is still on its way.
    expect(summary.results[1]).toMatchObject({ queued: true });
    expect(summary.results[2].error).toMatch(/no longer receives/);
  });

  it('fails clearly when there is no mail provider at all', async () => {
    const { service, tenant } = buildWith(async () => relay, {});
    const summary = await service.sendRfqInvites(invite);
    expect(summary.configured).toBe(false);
    expect(summary.failed).toBe(1);
    expect(tenant).not.toHaveBeenCalled();
  });
});
