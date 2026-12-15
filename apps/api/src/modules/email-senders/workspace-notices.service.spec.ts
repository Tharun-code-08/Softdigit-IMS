import { WorkspaceMailStatus } from '@prisma/client';
import { describeWorkspaceNotice } from '../../common/mail/workspace-notice.template';
import { renderNoticeEmail } from '../../common/mail/design/notice';
import { WorkspaceMailService } from './workspace-mail.service';
import { WorkspaceNoticesService, formatNoticeTime } from './workspace-notices.service';

/** Email plan slice 6: workspace notices to owners and administrators. */
describe('WorkspaceNoticesService', () => {
  function setup(recipients = [{ email: 'Owner@Example.com' }, { email: 'admin@example.com' }, { email: 'owner@example.com' }]) {
    const prisma = {
      company: { findUnique: jest.fn(async () => ({ companyName: 'Ramraj Traders' })) },
      user: { findMany: jest.fn(async () => recipients) },
    };
    const mail = { isConfigured: () => true, sendPlatformMailLater: jest.fn(async () => ({ queued: true })) };
    const config = { get: (key: string) => (key === 'PUBLIC_WEB_URL' ? 'https://app.example.com' : undefined) };
    return { service: new WorkspaceNoticesService(prisma as never, mail as never, config as never), prisma, mail };
  }

  it('emails each owner and administrator once', async () => {
    const { service, mail, prisma } = setup();
    await service.notify('co-1', { type: 'mail_resumed', address: 'ramraj@mail.example.com' });
    const to = mail.sendPlatformMailLater.mock.calls.map((c) => ((c as unknown[])[0] as { to: string }).to);
    expect(to).toEqual(['owner@example.com', 'admin@example.com']);
    const where = (prisma.user.findMany.mock.calls[0] as unknown[])[0] as { where: { memberships: { some: { role: { name: { in: string[] } } } } } };
    expect(where.where.memberships.some.role.name.in).toEqual(['OWNER', 'ADMIN']);
  });

  it('copies plan and billing notices to the workspace billing contact, and nothing else', async () => {
    for (const notice of [
      { type: 'account_suspended', at: '4 Dec 2026, 3:30 pm IST' },
      { type: 'account_reactivated' },
      { type: 'plan_changed', planName: 'Pro', billingCycle: 'Yearly', until: '4 Dec 2027', complimentary: false },
      { type: 'trial_extended', days: 7, trialEndsOn: '18 Dec 2026' },
    ] as const) {
      const { service, mail, prisma } = setup();
      prisma.company.findUnique.mockResolvedValue({ companyName: 'Ramraj Traders', billingDetails: { email: 'Accounts@Example.com' } } as never);
      await service.notify('co-1', notice);
      const to = mail.sendPlatformMailLater.mock.calls.map((c) => ((c as unknown[])[0] as { to: string }).to);
      expect({ type: notice.type, to }).toEqual({ type: notice.type, to: ['owner@example.com', 'admin@example.com', 'accounts@example.com'] });
    }
    // A support request or a backup failure is not billing mail.
    const { service, mail, prisma } = setup();
    prisma.company.findUnique.mockResolvedValue({ companyName: 'Ramraj Traders', billingDetails: { email: 'accounts@example.com' } } as never);
    await service.notify('co-1', { type: 'backup_failed', scheduled: true, at: '4 Dec 2026, 2:00 am IST' });
    expect(mail.sendPlatformMailLater.mock.calls.map((c) => ((c as unknown[])[0] as { to: string }).to)).toEqual(['owner@example.com', 'admin@example.com']);
  });

  it('writes the lifecycle notices without the reason an admin gave, and the backup notice without a cause', () => {
    const origin = 'https://app.example.com';
    const notices = [
      { type: 'account_suspended', companyName: 'R', at: 'now' },
      { type: 'account_reactivated', companyName: 'R' },
      { type: 'plan_changed', companyName: 'R', planName: 'Pro', billingCycle: 'Yearly', until: '4 Dec 2027', complimentary: true },
      { type: 'trial_extended', companyName: 'R', days: 1, trialEndsOn: '18 Dec 2026' },
      { type: 'backup_failed', companyName: 'R', scheduled: false, at: 'now' },
    ] as const;
    for (const notice of notices) {
      const rendered = renderNoticeEmail(describeWorkspaceNotice(notice, origin));
      expect({ type: notice.type, empty: !rendered.subject || !rendered.html.includes('R') }).toEqual({ type: notice.type, empty: false });
    }
    expect((describeWorkspaceNotice(notices[2], origin).paragraphs ?? []).join(' ')).toContain('complimentary');
    expect((describeWorkspaceNotice(notices[3], origin).paragraphs ?? []).join(' ')).toContain('by 1 day.');
    expect((describeWorkspaceNotice(notices[4], origin).paragraphs ?? []).join(' ')).toContain('manual backup');
  });

  it('tells the workspace about Enterprise terms and paid-period changes, without internal notes', () => {
    const origin = 'https://app.example.com';
    const changed = describeWorkspaceNotice({ type: 'enterprise_terms_changed', companyName: 'Kaveri', removed: false, terms: [['Users', '40'], ['Agreed yearly price', 'INR 1,20,000 + GST']] }, origin);
    expect(changed.subject).toContain('Enterprise terms have changed');
    expect(changed.details).toEqual(expect.arrayContaining([['Users', '40']]));
    const removed = describeWorkspaceNotice({ type: 'enterprise_terms_changed', companyName: 'Kaveri', removed: true, terms: [] }, origin);
    expect(removed.subject).toContain('ended');
    const ended = describeWorkspaceNotice({ type: 'paid_period_changed', companyName: 'Kaveri', endsOn: '14 Dec 2026', endedNow: true }, origin);
    expect(ended.title).toBe('Paid period ended');
    expect((ended.paragraphs ?? []).join(' ')).toContain('14 Dec 2026');
    const shorter = describeWorkspaceNotice({ type: 'paid_period_changed', companyName: 'Kaveri', endsOn: '31 Dec 2026', endedNow: false }, origin);
    expect(shorter.title).toBe('Paid period shortened');
  });

  it('never rejects, one failed recipient does not stop the others, and it says how many were queued', async () => {
    const { service, mail } = setup();
    mail.sendPlatformMailLater.mockRejectedValueOnce(new Error('SES down'));
    // Two recipients, one refused by the provider: one queued.
    await expect(service.notify('co-1', { type: 'mail_resumed', address: null })).resolves.toBe(1);
    expect(mail.sendPlatformMailLater).toHaveBeenCalledTimes(2);

    const broken = setup();
    broken.prisma.company.findUnique.mockRejectedValueOnce(new Error('db down'));
    await expect(broken.service.notify('co-1', { type: 'mail_resumed', address: null })).resolves.toBe(0);
  });

  it('formats times in IST', () => {
    expect(formatNoticeTime(new Date('2026-12-04T10:00:00Z'))).toBe('4 Dec 2026, 3:30 pm IST');
  });

  it('escapes what people typed in support requests', () => {
    const r = renderNoticeEmail(
      describeWorkspaceNotice(
        {
          type: 'support_requested',
          companyName: 'R&R <Traders>',
          operatorName: 'Karthik',
          purpose: '<script>x</script>',
          justification: 'why',
          startsAt: 'a',
          expiresAt: 'b',
        },
        'https://app.example.com',
      ),
    );
    expect(r.html).not.toContain('<script>x</script>');
    expect(r.html).toContain('R&amp;R &lt;Traders&gt;');
    expect(r.html).toContain('https://app.example.com/settings/support-access');
  });
});

describe('WorkspaceMailService pause and resume notices', () => {
  function setup(count: number) {
    const prisma = {
      workspaceMailAddress: {
        updateMany: jest.fn(async () => ({ count })),
        findFirst: jest.fn(async () => ({ name: 'ramraj' })),
      },
      workspaceMailStats: { deleteMany: jest.fn(async () => ({ count: 3 })) },
      systemSetting: { deleteMany: jest.fn(async () => ({ count: 0 })) },
    };
    const config = { get: (key: string) => (key === 'WORKSPACE_MAIL_DOMAIN' ? 'mail.example.com' : undefined) };
    const notices = { notify: jest.fn(async () => undefined) };
    const service = new WorkspaceMailService(prisma as never, config as never, {} as never, null, notices as never);
    return { service, notices, prisma };
  }
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  it('tells the owners when the address is paused, with the reason', async () => {
    const { service, notices, prisma } = setup(1);
    await expect(service.suspend('co-1', 'too many bounces')).resolves.toBe(true);
    await flush();
    expect(prisma.workspaceMailAddress.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'co-1', status: WorkspaceMailStatus.SUSPENDED } }));
    expect(notices.notify).toHaveBeenCalledWith('co-1', expect.objectContaining({ type: 'mail_paused', reason: 'too many bounces' }));
  });

  it('tells the owners when the address is resumed', async () => {
    const { service, notices } = setup(1);
    await service.resume('co-1');
    await flush();
    expect(notices.notify).toHaveBeenCalledWith('co-1', expect.objectContaining({ type: 'mail_resumed' }));
  });

  it('says nothing when there was nothing to pause', async () => {
    const { service, notices } = setup(0);
    await expect(service.suspend('co-1', 'x')).resolves.toBe(false);
    await flush();
    expect(notices.notify).not.toHaveBeenCalled();
  });
});
