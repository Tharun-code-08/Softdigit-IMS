import { BadRequestException, ConflictException } from '@nestjs/common';
import { MailRefusedError, SuppressedRecipientError } from '../../common/mail/mail-failure';
import { MarketingCampaignService } from './marketing-campaign.service';

/**
 * Mail plan 3.1: the rules that keep a campaign from reaching the wrong person, or the same person twice.
 * The whole start-to-finish flow against a real database is in test/marketing-campaigns.e2e-spec.ts.
 */
const CAMPAIGN = '11111111-2222-4333-8444-555555555555';
const RECIPIENT = '99999999-aaaa-4bbb-8ccc-dddddddddddd';
const USER = '0b6f1d7e-2c1a-4d8e-9f3a-5a6b7c8d9e01';

type Status = 'QUEUED' | 'SENDING' | 'SENT' | 'SKIPPED' | 'FAILED';
type Row = { id: string; status: Status; userId: string | null; email: string; campaign: { id: string; status: string; segment: string; subject: string; preheader: string | null; content: unknown } };

function setup(opts: { env?: Record<string, string>; recipient?: Partial<Row> | null; campaignStatus?: string; eligible?: boolean; open?: number; deliver?: jest.Mock; adminUser?: boolean } = {}) {
  const env: Record<string, string> = {
    MAIL_TRANSPORT: 'json',
    MARKETING_SEND_ENABLED: 'true',
    MARKETING_FROM: 'news@news.softdigitconsulting.com',
    MARKETING_SES_CONFIGURATION_SET: 'softdigit-marketing',
    MARKETING_POSTAL_ADDRESS: '12 MG Road, Chennai 600001',
    PLATFORM_ADMIN_EMAILS: 'boss@softdigitconsulting.com',
    ...opts.env,
  };
  const campaign = { id: CAMPAIGN, status: opts.campaignStatus ?? 'SENDING', segment: 'all', subject: 'News', preheader: null, content: { heading: 'Hi', paragraphs: ['Hello'] } };
  const row: Row | null =
    opts.recipient === null ? null : { id: RECIPIENT, status: 'QUEUED', userId: USER, email: 'priya@example.com', campaign, ...opts.recipient };
  const prisma = {
    marketingCampaignRecipient: {
      findUnique: jest.fn(async () => row),
      updateMany: jest.fn(async (args: { where: { status?: unknown }; data: { status?: Status } }) => {
        // A claim only wins while the row is still QUEUED.
        if (row && args.where.status === 'QUEUED') {
          if (row.status !== 'QUEUED') return { count: 0 };
          if (args.data.status) row.status = args.data.status;
          return { count: 1 };
        }
        if (row && args.data.status) row.status = args.data.status;
        return { count: 1 };
      }),
      count: jest.fn(async () => opts.open ?? 0),
    },
    marketingCampaign: { updateMany: jest.fn(async () => ({ count: 1 })), findUnique: jest.fn(async () => campaign) },
    user: { findUnique: jest.fn(async () => (opts.adminUser === false ? null : { id: USER })) },
  };
  const deliver = opts.deliver ?? jest.fn(async () => ({ messageId: '<m@x>', providerMessageId: 'ses-1' }));
  const mail = {
    isConfigured: () => true,
    marketingSettings: () => (env.MARKETING_FROM && env.MARKETING_SES_CONFIGURATION_SET ? { from: env.MARKETING_FROM, configurationSet: env.MARKETING_SES_CONFIGURATION_SET } : null),
    deliverMarketingMail: deliver,
  };
  const audience = { isEligible: jest.fn(async () => opts.eligible ?? true), resolve: jest.fn(async () => []) };
  const preferences = {
    newsLinksFor: jest.fn(() => ({ unsubscribePageUrl: 'https://app.example.com/email-preferences/unsubscribe?token=n', oneClickUrl: 'https://app.example.com/api/v1/email-preferences/unsubscribe?token=n' })),
  };
  const queue = { addBulk: jest.fn(async () => []) };
  const config = { get: (key: string) => env[key] };
  const service = new MarketingCampaignService(prisma as never, config as never, mail as never, audience as never, preferences as never, queue as never);
  return { service, prisma, deliver, audience, preferences, queue, row };
}

describe('readiness and the kill switch', () => {
  it('can send only with the setup complete and the switch on', () => {
    expect(setup().service.readiness()).toEqual({ sendingEnabled: true, setupProblems: [], canTest: true, canSend: true });
    expect(setup({ env: { MARKETING_SEND_ENABLED: 'false' } }).service.readiness()).toMatchObject({ canTest: true, canSend: false, sendingEnabled: false });
    expect(setup({ env: { MARKETING_SEND_ENABLED: 'TRUE ' } }).service.readiness().sendingEnabled).toBe(true);
    // Anything but "true" is off.
    for (const value of ['1', 'yes', '']) expect(setup({ env: { MARKETING_SEND_ENABLED: value } }).service.readiness().sendingEnabled).toBe(false);
  });

  it('lists what is missing, and refuses a test or a send without it', () => {
    const { service } = setup({ env: { MARKETING_FROM: '', MARKETING_POSTAL_ADDRESS: '' } });
    const r = service.readiness();
    expect(r.canTest).toBe(false);
    expect(r.canSend).toBe(false);
    expect(r.setupProblems.join(' ')).toMatch(/MARKETING_FROM/);
    expect(r.setupProblems.join(' ')).toMatch(/MARKETING_POSTAL_ADDRESS/);
  });
});

describe('a test send', () => {
  it('goes only to a platform admin who has an account, through the campaign sender', async () => {
    const { service, deliver } = setup();
    await expect(service.testSend(CAMPAIGN, 'Boss@SoftdigitConsulting.com')).resolves.toMatchObject({ to: 'boss@softdigitconsulting.com' });
    const sent = deliver.mock.calls[0][0] as { subject: string; headers: Record<string, string>; recipientId: string };
    expect(sent.subject).toBe('[Test] News');
    expect(sent.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(sent.recipientId).toBe('00000000-0000-0000-0000-000000000000'); // no recipient row, so its events change nothing
  });

  it('refuses anyone who is not a platform admin, and any address without an account', async () => {
    const a = setup();
    await expect(a.service.testSend(CAMPAIGN, 'customer@example.com')).rejects.toBeInstanceOf(BadRequestException);
    const b = setup({ adminUser: false });
    await expect(b.service.testSend(CAMPAIGN, 'boss@softdigitconsulting.com')).rejects.toBeInstanceOf(BadRequestException);
    expect(a.deliver).not.toHaveBeenCalled();
    expect(b.deliver).not.toHaveBeenCalled();
  });

  it('needs the setup, but not the kill switch (a test is how the setup is proved)', async () => {
    const off = setup({ env: { MARKETING_SEND_ENABLED: 'false' } });
    await expect(off.service.testSend(CAMPAIGN, 'boss@softdigitconsulting.com')).resolves.toBeDefined();
    const unset = setup({ env: { MARKETING_SES_CONFIGURATION_SET: '' } });
    await expect(unset.service.testSend(CAMPAIGN, 'boss@softdigitconsulting.com')).rejects.toBeInstanceOf(ConflictException);
    expect(unset.deliver).not.toHaveBeenCalled();
  });
});

describe('starting a campaign', () => {
  it('is refused while sending is switched off, before anything is read or queued', async () => {
    const { service, audience, queue } = setup({ env: { MARKETING_SEND_ENABLED: 'false' } });
    await expect(service.start(CAMPAIGN, { confirmCount: 3, requestId: RECIPIENT, adminId: USER, adminEmail: 'a@b.co' })).rejects.toThrow(/switched off/);
    expect(audience.resolve).not.toHaveBeenCalled();
    expect(queue.addBulk).not.toHaveBeenCalled();
  });

  it('is refused when the number typed is not the number of people, and sends nothing', async () => {
    const { service, audience, queue } = setup({ campaignStatus: 'DRAFT' });
    audience.resolve.mockResolvedValue([{ id: USER, email: 'a@b.co' }, { id: RECIPIENT, email: 'c@d.co' }] as never);
    await expect(service.start(CAMPAIGN, { confirmCount: 3, requestId: RECIPIENT, adminId: USER, adminEmail: 'a@b.co' })).rejects.toThrow(/now 2 people, not 3/);
    expect(queue.addBulk).not.toHaveBeenCalled();
  });

  it('is refused for a campaign that has already started, so it cannot be sent twice', async () => {
    for (const status of ['SENDING', 'PAUSED', 'SENT', 'CANCELLED']) {
      const { service, audience, queue } = setup({ campaignStatus: status });
      await expect(service.start(CAMPAIGN, { confirmCount: 1, requestId: RECIPIENT, adminId: USER, adminEmail: 'a@b.co' })).rejects.toThrow(/already started or cancelled/);
      expect(audience.resolve).not.toHaveBeenCalled();
      expect(queue.addBulk).not.toHaveBeenCalled();
    }
  });

  it('is refused when nobody has asked for the news', async () => {
    const { service, queue } = setup({ campaignStatus: 'DRAFT' });
    await expect(service.start(CAMPAIGN, { confirmCount: 1, requestId: RECIPIENT, adminId: USER, adminEmail: 'a@b.co' })).rejects.toThrow(/Nobody would receive/);
    expect(queue.addBulk).not.toHaveBeenCalled();
  });
});

describe('sending to one recipient', () => {
  it('sends with the person\'s own signed unsubscribe link and one-click headers, and records it', async () => {
    const { service, deliver, preferences, row } = setup();
    await expect(service.deliverRecipient(RECIPIENT)).resolves.toBe('sent');
    expect(preferences.newsLinksFor).toHaveBeenCalledWith(USER);
    const sent = deliver.mock.calls[0][0] as { to: string; html: string; headers: Record<string, string>; campaignId: string; recipientId: string };
    expect(sent.to).toBe('priya@example.com');
    expect(sent.html).toContain('email-preferences/unsubscribe?token=n');
    expect(sent.html).toContain('12 MG Road, Chennai 600001');
    expect(sent.headers['List-Unsubscribe']).toContain('api/v1/email-preferences/unsubscribe?token=n');
    expect(sent.campaignId).toBe(CAMPAIGN);
    expect(sent.recipientId).toBe(RECIPIENT);
    expect(row?.status).toBe('SENT');
  });

  it('does nothing while sending is switched off: the recipient stays queued for when it is switched back on', async () => {
    const { service, deliver, row } = setup({ env: { MARKETING_SEND_ENABLED: 'false' } });
    await expect(service.deliverRecipient(RECIPIENT)).resolves.toBe('disabled');
    expect(deliver).not.toHaveBeenCalled();
    expect(row?.status).toBe('QUEUED');
  });

  it('does nothing for a campaign that is paused, cancelled or finished, and leaves the recipient as it was', async () => {
    for (const status of ['PAUSED', 'CANCELLED', 'SENT', 'DRAFT']) {
      const { service, deliver, row } = setup({ campaignStatus: status });
      await expect(service.deliverRecipient(RECIPIENT)).resolves.toBe('campaign-not-sending');
      expect(deliver).not.toHaveBeenCalled();
      expect(row?.status).toBe('QUEUED');
    }
  });

  it('never sends to a recipient that is not queued: a repeated job cannot send twice', async () => {
    for (const status of ['SENDING', 'SENT', 'SKIPPED', 'FAILED'] as const) {
      const { service, deliver } = setup({ recipient: { status } });
      await expect(service.deliverRecipient(RECIPIENT)).resolves.toBe('not-queued');
      expect(deliver).not.toHaveBeenCalled();
    }
    await expect(setup({ recipient: null }).service.deliverRecipient(RECIPIENT)).resolves.toBe('not-queued');
  });

  it('claims the recipient before calling the provider, and loses gracefully when another worker got there first', async () => {
    const a = setup();
    await a.service.deliverRecipient(RECIPIENT);
    const claim = a.prisma.marketingCampaignRecipient.updateMany.mock.calls[0][0] as { where: unknown; data: { status: string } };
    expect(claim).toMatchObject({ where: { id: RECIPIENT, status: 'QUEUED' }, data: { status: 'SENDING' } });
    // Another worker claims between our read and our claim: the claim updates nothing, and nothing is sent.
    const b = setup();
    b.prisma.marketingCampaignRecipient.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(b.service.deliverRecipient(RECIPIENT)).resolves.toBe('claimed-elsewhere');
    expect(b.deliver).not.toHaveBeenCalled();
  });

  it('skips someone who is no longer opted in, or whose workspace has since opted out, without calling the provider', async () => {
    const { service, deliver, row } = setup({ eligible: false });
    await expect(service.deliverRecipient(RECIPIENT)).resolves.toBe('skipped');
    expect(deliver).not.toHaveBeenCalled();
    expect(row?.status).toBe('SKIPPED');
    const gone = setup({ recipient: { userId: null }, eligible: true });
    await expect(gone.service.deliverRecipient(RECIPIENT)).resolves.toBe('skipped');
    expect(gone.deliver).not.toHaveBeenCalled();
  });

  it('skips an address that has been suppressed since the campaign started', async () => {
    const { service, row } = setup({ deliver: jest.fn(async () => { throw new SuppressedRecipientError('priya@example.com'); }) });
    await expect(service.deliverRecipient(RECIPIENT)).resolves.toBe('skipped');
    expect(row?.status).toBe('SKIPPED');
  });

  it('records a failure and does not try again by itself', async () => {
    const deliver = jest.fn(async () => { throw new MailRefusedError('NO_SENDER', 'Campaign email is not set up'); });
    const { service, row, prisma } = setup({ deliver });
    await expect(service.deliverRecipient(RECIPIENT)).resolves.toBe('failed');
    expect(row?.status).toBe('FAILED');
    expect(deliver).toHaveBeenCalledTimes(1);
    const failure = prisma.marketingCampaignRecipient.updateMany.mock.calls.map((c) => c[0] as { data: { lastError?: string } }).find((c) => c.data.lastError);
    expect(failure?.data.lastError).toBe('Campaign email is not set up');
  });

  it('finishes the campaign once nobody is waiting, and not before', async () => {
    const waiting = setup({ open: 2 });
    await waiting.service.deliverRecipient(RECIPIENT);
    expect(waiting.prisma.marketingCampaign.updateMany).not.toHaveBeenCalled();
    const done = setup({ open: 0 });
    await done.service.deliverRecipient(RECIPIENT);
    expect(done.prisma.marketingCampaign.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: CAMPAIGN, status: 'SENDING' }, data: expect.objectContaining({ status: 'SENT' }) }));
  });
});
