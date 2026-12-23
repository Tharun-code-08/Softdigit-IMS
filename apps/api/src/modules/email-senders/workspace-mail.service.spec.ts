import { BadRequestException, ConflictException, ForbiddenException, HttpException } from '@nestjs/common';
import { Prisma, RoleName, SubscriptionPlan, SubscriptionStatus, WorkspaceMailStatus } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import type { ResolvedWorkspaceAddressSender } from './email-sender.constants';
import type { ResolvedRelaySender } from './email-sender.constants';
import { WORKSPACE_MAIL_PAUSE, WorkspaceMailService, workspaceMailDay } from './workspace-mail.service';

/** SystemSetting rows kept in memory: the workspace's relay pause flag lives there. */
function fakeSettings(initial: Record<string, unknown> = {}) {
  const rows = new Map<string, unknown>(Object.entries(initial));
  return {
    rows,
    findUnique: jest.fn(async ({ where }: { where: { key: string } }) => (rows.has(where.key) ? { key: where.key, value: rows.get(where.key) } : null)),
    upsert: jest.fn(async ({ where, create }: { where: { key: string }; create: { value: unknown } }) => { rows.set(where.key, create.value); return {}; }),
    deleteMany: jest.fn(async ({ where }: { where: { key: string } }) => ({ count: rows.delete(where.key) ? 1 : 0 })),
  };
}

/**
 * Mail plan slice 2: a paid workspace claims name@WORKSPACE_MAIL_DOMAIN once, sends its
 * documents from it through the platform's provider, and is held to a daily cap.
 */
const DOMAIN = 'mail.softdigitconsulting.com';
const owner = { id: 'u1', email: 'owner@ramraj.test', companyId: 'co-1', role: RoleName.OWNER } as RequestUser;
const paid = { companyName: 'Ramraj Cotton', subscriptionPlan: SubscriptionPlan.PRO, subscriptionStatus: SubscriptionStatus.ACTIVE, trialEndsAt: null, subscriptionEndsAt: new Date(Date.now() + 30 * 864e5) };
const row = (over: Record<string, unknown> = {}) => ({
  id: 'addr-1', name: 'ramraj', companyId: 'co-1', displayName: 'Ramraj Cotton', forwardToEmail: 'owner@ramraj.test',
  status: WorkspaceMailStatus.ACTIVE, useForSending: true, suspendedReason: null, createdAt: new Date('2027-02-04T00:00:00Z'), ...over,
});

function fakeRedis() {
  const store = new Map<string, number>();
  return {
    store,
    get: jest.fn(async (key: string) => (store.has(key) ? String(store.get(key)) : null)),
    incrby: jest.fn(async (key: string, n: number) => { store.set(key, (store.get(key) ?? 0) + n); return store.get(key)!; }),
    decrby: jest.fn(async (key: string, n: number) => { store.set(key, (store.get(key) ?? 0) - n); return store.get(key)!; }),
    expire: jest.fn(async () => 1),
  };
}

function setup(opts: { company?: object | null; address?: object | null; env?: Record<string, string>; redis?: ReturnType<typeof fakeRedis> | null } = {}) {
  const env: Record<string, string> = { WORKSPACE_MAIL_DOMAIN: DOMAIN, SMTP_HOST: 'email-smtp.ap-south-1.amazonaws.com', ...opts.env };
  const prisma = {
    company: { findUnique: jest.fn().mockResolvedValue(opts.company === undefined ? paid : opts.company) },
    workspaceMailAddress: {
      findFirst: jest.fn().mockResolvedValue(opts.address ?? null),
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => row(data)),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => row({ ...(opts.address ?? {}), ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) })),
    },
    systemSetting: fakeSettings(),
    shop: { findFirst: jest.fn().mockResolvedValue({ email: 'shop@ramraj.test' }) },
    user: { findFirst: jest.fn().mockResolvedValue({ email: 'owner@ramraj.test' }) },
  };
  const audit = { logTenant: jest.fn() };
  const redis = opts.redis === undefined ? fakeRedis() : opts.redis;
  const config = { get: (key: string) => env[key] };
  const svc = new WorkspaceMailService(prisma as never, config as never, audit as never, redis as never);
  return { svc, prisma, audit, redis };
}

const saved = { domain: process.env.WORKSPACE_MAIL_DOMAIN, smtp: process.env.SMTP_HOST, transport: process.env.MAIL_TRANSPORT };
beforeAll(() => { delete process.env.WORKSPACE_MAIL_DOMAIN; delete process.env.SMTP_HOST; delete process.env.MAIL_TRANSPORT; });
afterAll(() => {
  for (const [key, value] of [['WORKSPACE_MAIL_DOMAIN', saved.domain], ['SMTP_HOST', saved.smtp], ['MAIL_TRANSPORT', saved.transport]] as const) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

describe('claiming a workspace address', () => {
  it('gives the owner of a paid workspace the name, with replies to their own inbox', async () => {
    const { svc, prisma, audit } = setup();
    const address = await svc.claim(owner, { name: ' RamRaj ' });
    expect(address).toMatchObject({ name: 'ramraj', email: `ramraj@${DOMAIN}`, displayName: 'Ramraj Cotton', forwardToEmail: 'owner@ramraj.test', useForSending: true });
    expect(prisma.workspaceMailAddress.create.mock.calls[0][0].data).toMatchObject({ name: 'ramraj', companyId: 'co-1', claimedById: 'u1' });
    expect(audit.logTenant).toHaveBeenCalledWith(owner, expect.objectContaining({ entityType: 'WORKSPACE_MAIL_ADDRESS' }));
  });

  it('is for the owner only', async () => {
    const { svc, prisma } = setup();
    await expect(svc.claim({ ...owner, role: RoleName.ADMIN }, { name: 'ramraj' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.workspaceMailAddress.create).not.toHaveBeenCalled();
  });

  it('is not part of a trial, an expired plan or a suspended subscription', async () => {
    for (const company of [
      { ...paid, subscriptionPlan: SubscriptionPlan.TRIAL, trialEndsAt: new Date(Date.now() + 864e5) },
      { ...paid, subscriptionEndsAt: new Date(Date.now() - 10 * 864e5) },
      { ...paid, subscriptionStatus: SubscriptionStatus.SUSPENDED },
    ]) {
      const { svc, prisma } = setup({ company });
      await expect(svc.claim(owner, { name: 'ramraj' })).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.workspaceMailAddress.create).not.toHaveBeenCalled();
    }
  });

  it('refuses names that break the rules before touching the database', async () => {
    const { svc, prisma } = setup();
    await expect(svc.claim(owner, { name: 'hdfcbank' })).rejects.toThrow(/not available/);
    await expect(svc.claim(owner, { name: 'ab' })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.workspaceMailAddress.create).not.toHaveBeenCalled();
  });

  it('says a name is taken when another workspace holds it', async () => {
    const { svc, prisma } = setup();
    prisma.workspaceMailAddress.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test' }));
    await expect(svc.claim(owner, { name: 'ramraj' })).rejects.toThrow('This name is already taken.');
  });

  it('can be done once: a second name goes through support', async () => {
    const { svc, prisma } = setup({ address: row() });
    await expect(svc.claim(owner, { name: 'ramraj2' })).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.workspaceMailAddress.create).not.toHaveBeenCalled();
  });

  it('is off until the server has a mail domain and a mail provider', async () => {
    await expect(setup({ env: { WORKSPACE_MAIL_DOMAIN: '' } }).svc.claim(owner, { name: 'ramraj' })).rejects.toThrow(/not available yet/);
    await expect(setup({ env: { SMTP_HOST: '' } }).svc.claim(owner, { name: 'ramraj' })).rejects.toThrow(/not available yet/);
  });
});

describe('availability and overview', () => {
  it('answers yes or no across every workspace without saying who holds a name', async () => {
    const { svc, prisma } = setup();
    await expect(svc.availability('Ramraj')).resolves.toEqual({ name: 'ramraj', available: true, message: null });
    prisma.workspaceMailAddress.findUnique.mockResolvedValue({ id: 'other' });
    await expect(svc.availability('ramraj')).resolves.toEqual({ name: 'ramraj', available: false, message: 'This name is already taken.' });
    await expect(svc.availability('admin')).resolves.toMatchObject({ available: false, message: expect.stringMatching(/not available/) });
  });

  it('tells the settings card the plan, a suggestion and today\'s use', async () => {
    const fresh = await setup().svc.overview(owner);
    expect(fresh).toMatchObject({ available: true, domain: DOMAIN, planAllowed: true, canClaim: true, dailyCap: 200, suggestion: 'ramrajcotton', defaultForwardTo: 'owner@ramraj.test', address: null });

    const redis = fakeRedis();
    redis.store.set(`workspace-mail:sent:co-1:${workspaceMailDay()}`, 12);
    const claimed = await setup({ address: row(), redis }).svc.overview(owner);
    expect(claimed).toMatchObject({ sentToday: 12, suggestion: '', address: { email: `ramraj@${DOMAIN}`, status: 'ACTIVE' } });

    const trial = await setup({ company: { ...paid, subscriptionPlan: SubscriptionPlan.TRIAL } }).svc.overview({ ...owner, role: RoleName.ADMIN });
    expect(trial).toMatchObject({ planAllowed: false, canClaim: false, requiredPlan: 'a paid plan' });
    await expect(setup({ env: { WORKSPACE_MAIL_DOMAIN: '' } }).svc.overview(owner)).resolves.toMatchObject({ available: false, domain: null });
  });
});

describe('resolving the address as a sender', () => {
  it('sends from the address with replies to the chosen inbox and the plan\'s cap', async () => {
    const pro = await setup({ address: row() }).svc.resolveSender('co-1');
    expect(pro?.sender).toMatchObject({ mode: 'workspace_address', companyId: 'co-1', fromEmail: `ramraj@${DOMAIN}`, fromName: 'Ramraj Cotton', replyTo: 'owner@ramraj.test', dailyCap: 200 });
    const plus = await setup({ address: row(), company: { ...paid, subscriptionPlan: SubscriptionPlan.PLUS } }).svc.resolveSender('co-1');
    expect(plus?.sender?.dailyCap).toBe(500);
  });

  it('is null when the workspace does not send from one', async () => {
    await expect(setup().svc.resolveSender('co-1')).resolves.toBeNull();
    const off = setup({ address: row(), env: { WORKSPACE_MAIL_DOMAIN: '' } });
    await expect(off.svc.resolveSender('co-1')).resolves.toBeNull();
    expect(off.prisma.workspaceMailAddress.findFirst).not.toHaveBeenCalled();
    // Only an address switched on for sending is looked up.
    const { svc, prisma } = setup();
    await svc.resolveSender('co-1');
    expect(prisma.workspaceMailAddress.findFirst.mock.calls[0][0].where).toMatchObject({ companyId: 'co-1', useForSending: true });
  });

  it('is blocked, with a reason, when paused or after a downgrade to a trial', async () => {
    const paused = await setup({ address: row({ status: WorkspaceMailStatus.SUSPENDED }) }).svc.resolveSender('co-1');
    expect(paused).toEqual({ blockedKind: 'paused', blocked: expect.stringMatching(/paused/) });
    const downgraded = await setup({ address: row(), company: { ...paid, subscriptionPlan: SubscriptionPlan.TRIAL } }).svc.resolveSender('co-1');
    expect(downgraded).toEqual({ blockedKind: 'plan', blocked: expect.stringMatching(/needs a paid plan/) });
  });
});

describe('daily cap', () => {
  const sender = { mode: 'workspace_address', companyId: 'co-1', dailyCap: 5 } as ResolvedWorkspaceAddressSender;

  it('counts recipients up to the cap, then refuses without counting the refused send', async () => {
    const { svc, redis } = setup();
    await svc.reserve(sender, 3);
    await svc.reserve(sender, 2);
    await expect(svc.reserve(sender, 1)).rejects.toMatchObject({ status: 429, message: expect.stringMatching(/today's limit of 5 emails/) });
    await expect(svc.reserve(sender, 1)).rejects.toBeInstanceOf(HttpException);
    await expect(svc.sentToday('co-1')).resolves.toBe(5);
    expect(redis!.expire).toHaveBeenCalledTimes(1);
  });

  it('gives back what a failed send reserved', async () => {
    const { svc } = setup();
    await svc.reserve(sender, 4);
    await svc.release(sender, 4);
    await expect(svc.sentToday('co-1')).resolves.toBe(0);
    await expect(svc.reserve(sender, 5)).resolves.toBeUndefined();
  });

  it('counts each workspace on its own', async () => {
    const { svc } = setup();
    await svc.reserve(sender, 5);
    await expect(svc.reserve({ ...sender, companyId: 'co-2' }, 5)).resolves.toBeUndefined();
  });

  it('lets mail through when the counter store is unreachable or absent', async () => {
    const broken = fakeRedis();
    broken.incrby.mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(setup({ redis: broken }).svc.reserve(sender, 50)).resolves.toBeUndefined();
    await expect(setup({ redis: null }).svc.reserve(sender, 50)).resolves.toBeUndefined();
  });

  it('uses the Indian calendar day', () => {
    expect(workspaceMailDay(new Date('2027-02-04T18:29:59Z'))).toBe('2027-02-04');
    expect(workspaceMailDay(new Date('2027-02-04T18:30:00Z'))).toBe('2027-02-05');
  });
});

describe('changing the address settings', () => {
  it('switches sending off and on, and records it', async () => {
    const { svc, prisma, audit } = setup({ address: row() });
    const updated = await svc.update(owner, { useForSending: false });
    expect(updated.useForSending).toBe(false);
    expect(prisma.workspaceMailAddress.update.mock.calls[0][0]).toMatchObject({ where: { id: 'addr-1' }, data: { useForSending: false } });
    expect(audit.logTenant).toHaveBeenCalled();
  });

  it('never changes the name', async () => {
    const { svc, prisma } = setup({ address: row() });
    await svc.update(owner, { displayName: 'Ramraj', forwardToEmail: 'Sales@Ramraj.test', name: 'other' } as never);
    const data = prisma.workspaceMailAddress.update.mock.calls[0][0].data;
    expect(data).toEqual({ displayName: 'Ramraj', forwardToEmail: 'sales@ramraj.test', useForSending: undefined });
  });
});

describe('delivery counts and the automatic pause', () => {
  function statsSetup(totals: { sent?: number; delivered?: number; bounced?: number; complained?: number } = {}, paused = 1, relayPaused = false) {
    const prisma = {
      systemSetting: fakeSettings(relayPaused ? { 'business_relay_pause:company:co-1': { reason: 'earlier' } } : {}),
      workspaceMailStats: {
        upsert: jest.fn().mockResolvedValue({}),
        update: jest.fn().mockResolvedValue({}),
        aggregate: jest.fn().mockResolvedValue({ _sum: { sent: totals.sent ?? null, delivered: totals.delivered ?? null, bounced: totals.bounced ?? null, complained: totals.complained ?? null } }),
        deleteMany: jest.fn().mockResolvedValue({ count: 3 }),
      },
      workspaceMailAddress: { updateMany: jest.fn().mockResolvedValue({ count: paused }) },
    };
    const svc = new WorkspaceMailService(prisma as never, { get: () => undefined } as never, { logTenant: jest.fn() } as never, null);
    return { svc, prisma };
  }
  const known = (code: string) => new Prisma.PrismaClientKnownRequestError('x', { code, clientVersion: 'test' });

  it('adds the day\'s counts for a workspace', async () => {
    const { svc, prisma } = statsSetup();
    await svc.addStats('co-1', '2027-02-06', { bounced: 2 });
    const call = prisma.workspaceMailStats.upsert.mock.calls[0][0];
    expect(call.where).toEqual({ companyId_day: { companyId: 'co-1', day: new Date('2027-02-06T00:00:00.000Z') } });
    expect(call.create).toMatchObject({ companyId: 'co-1', sent: 0, delivered: 0, bounced: 2, complained: 0 });
    expect(call.update).toEqual({ sent: { increment: 0 }, delivered: { increment: 0 }, bounced: { increment: 2 }, complained: { increment: 0 } });
    await svc.addStats('co-1', '2027-02-06', {});
    expect(prisma.workspaceMailStats.upsert).toHaveBeenCalledTimes(1);
  });

  it('copes with two events creating the day at once, and with a company that is gone', async () => {
    const racing = statsSetup();
    racing.prisma.workspaceMailStats.upsert.mockRejectedValue(known('P2002'));
    await racing.svc.addStats('co-1', '2027-02-06', { sent: 1 });
    expect(racing.prisma.workspaceMailStats.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ sent: { increment: 1 } }) }));

    const gone = statsSetup();
    gone.prisma.workspaceMailStats.upsert.mockRejectedValue(known('P2003'));
    await expect(gone.svc.addStats('co-x', '2027-02-06', { sent: 1 })).resolves.toBeUndefined();

    const broken = statsSetup();
    broken.prisma.workspaceMailStats.upsert.mockRejectedValue(new Error('database unavailable'));
    await expect(broken.svc.addStats('co-1', '2027-02-06', { sent: 1 })).rejects.toThrow('database unavailable');
  });

  it('looks at the last 7 days', async () => {
    const { svc, prisma } = statsSetup({ sent: 40, bounced: 1 });
    await expect(svc.recentStats('co-1', new Date('2027-02-06T10:00:00Z'))).resolves.toEqual({ sent: 40, delivered: 0, bounced: 1, complained: 0 });
    expect(prisma.workspaceMailStats.aggregate.mock.calls[0][0].where).toEqual({ companyId: 'co-1', day: { gte: new Date('2027-01-31T00:00:00.000Z') } });
    expect(WORKSPACE_MAIL_PAUSE).toEqual({ windowDays: 7, bounce: { min: 5, rate: 0.05 }, complaint: { min: 2, rate: 0.005 } });
  });

  it('pauses for bounces only past both the minimum count and the rate', async () => {
    // A few bad addresses in a small batch: not enough bounces.
    await expect(statsSetup({ sent: 20, bounced: 4 }).svc.pauseIfUnhealthy('co-1')).resolves.toBeNull();
    // Many bounces, but a tiny share of a large sender.
    await expect(statsSetup({ sent: 400, bounced: 6 }).svc.pauseIfUnhealthy('co-1')).resolves.toBeNull();
    const bad = statsSetup({ sent: 60, bounced: 6 });
    await expect(bad.svc.pauseIfUnhealthy('co-1')).resolves.toBe('too many emails went to addresses that do not exist (6 of 60 in the last 7 days)');
    expect(bad.prisma.workspaceMailAddress.updateMany).toHaveBeenCalledWith({
      where: { companyId: 'co-1', status: 'ACTIVE' },
      data: { status: 'SUSPENDED', suspendedReason: 'too many emails went to addresses that do not exist (6 of 60 in the last 7 days)' },
    });
  });

  it('pauses for spam complaints at a much lower rate', async () => {
    await expect(statsSetup({ sent: 100, complained: 1 }).svc.pauseIfUnhealthy('co-1')).resolves.toBeNull();
    await expect(statsSetup({ sent: 1000, complained: 2 }).svc.pauseIfUnhealthy('co-1')).resolves.toBeNull();
    await expect(statsSetup({ sent: 100, complained: 2 }).svc.pauseIfUnhealthy('co-1')).resolves.toMatch(/marked the emails as spam \(2 of 100/);
  });

  it('works from deliveries and bounces when "sent" events are not published', async () => {
    await expect(statsSetup({ delivered: 15, bounced: 5 }).svc.pauseIfUnhealthy('co-1')).resolves.toMatch(/5 of 20/);
  });

  it('reports a pause once: an address already paused is left alone', async () => {
    await expect(statsSetup({ sent: 60, bounced: 6 }, 0, true).svc.pauseIfUnhealthy('co-1')).resolves.toBeNull();
  });

  it('resuming starts the counts afresh, so the next bounce does not pause it again', async () => {
    const { svc, prisma } = statsSetup({}, 1);
    await expect(svc.resume('co-1')).resolves.toBe(true);
    expect(prisma.workspaceMailAddress.updateMany).toHaveBeenCalledWith({ where: { companyId: 'co-1', status: 'SUSPENDED' }, data: { status: 'ACTIVE', suspendedReason: null } });
    expect(prisma.workspaceMailStats.deleteMany).toHaveBeenCalledWith({ where: { companyId: 'co-1' } });
    const none = statsSetup({}, 0);
    await expect(none.svc.resume('co-1')).resolves.toBe(false);
    expect(none.prisma.workspaceMailStats.deleteMany).not.toHaveBeenCalled();
  });
});

describe('receiving mail at workspace addresses', () => {
  const inbound = { SES_INBOUND_TOPIC_ARN: 'arn:aws:sns:ap-south-1:123456789012:ses-inbound', MAIL_INBOUND_BUCKET: 'softdigit-inbound-mail' };

  it('sends replies to the address itself once receiving is set up, and to the owner\'s inbox until then', async () => {
    const on = await setup({ address: row(), env: inbound }).svc.resolveSender('co-1');
    expect(on?.sender?.replyTo).toBe(`ramraj@${DOMAIN}`);
    const partial: Record<string, string>[] = [{}, { SES_INBOUND_TOPIC_ARN: inbound.SES_INBOUND_TOPIC_ARN }, { MAIL_INBOUND_BUCKET: inbound.MAIL_INBOUND_BUCKET }];
    for (const env of partial) {
      const off = await setup({ address: row(), env }).svc.resolveSender('co-1');
      expect(off?.sender?.replyTo).toBe('owner@ramraj.test');
    }
  });

  it('finds the workspaces that own recipient addresses on the mail domain', async () => {
    const { svc, prisma } = setup();
    const findMany = jest.fn().mockResolvedValue([{ companyId: 'co-1', name: 'ramraj', displayName: 'Ramraj Cotton', forwardToEmail: 'owner@ramraj.test' }]);
    (prisma.workspaceMailAddress as Record<string, unknown>).findMany = findMany;
    const found = await svc.findByRecipients([` RamRaj@${DOMAIN.toUpperCase()} `, 'ceo@softdigitconsulting.com', `ramraj@${DOMAIN}`, `ghost@${DOMAIN}`, `x@evil-${DOMAIN}`]);
    expect(found).toEqual([{ companyId: 'co-1', name: 'ramraj', email: `ramraj@${DOMAIN}`, displayName: 'Ramraj Cotton', forwardToEmail: 'owner@ramraj.test' }]);
    // Only names on our own domain are looked up; a released address or one without a company is not a recipient.
    expect(findMany.mock.calls[0][0].where).toEqual({ name: { in: ['ramraj', 'ghost'] }, status: { not: 'RELEASED' }, companyId: { not: null } });
  });

  it('looks nothing up when no recipient is on the mail domain, or the feature is off', async () => {
    const { svc, prisma } = setup();
    const findMany = jest.fn();
    (prisma.workspaceMailAddress as Record<string, unknown>).findMany = findMany;
    await expect(svc.findByRecipients(['ceo@softdigitconsulting.com', ''])).resolves.toEqual([]);
    await expect(setup({ env: { WORKSPACE_MAIL_DOMAIN: '' } }).svc.findByRecipients([`ramraj@${DOMAIN}`])).resolves.toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('sending from the platform address (the relay)', () => {
  const trial = { ...paid, subscriptionPlan: SubscriptionPlan.TRIAL, trialEndsAt: new Date(Date.now() + 5 * 864e5), subscriptionEndsAt: null };
  const relay = (over: Partial<ResolvedRelaySender> = {}) => ({ mode: 'platform_relay', companyId: 'co-1', fromName: 'Ramraj Cotton', replyTo: 'shop@ramraj.test', dailyCap: 3, ...over }) as ResolvedRelaySender;

  it("sends as the business, with replies to the shop's own email and a cap by plan", async () => {
    const lookup = await setup().svc.resolveRelay('co-1');
    expect(lookup.sender).toEqual({ mode: 'platform_relay', companyId: 'co-1', fromName: 'Ramraj Cotton', replyTo: 'shop@ramraj.test', dailyCap: 200 });
    expect((await setup({ company: trial }).svc.resolveRelay('co-1')).sender?.dailyCap).toBe(25);
    expect((await setup({ company: { ...paid, subscriptionPlan: SubscriptionPlan.PLUS } }).svc.resolveRelay('co-1')).sender?.dailyCap).toBe(500);
  });

  it("replies to the owner when the shop has no email on file", async () => {
    const { svc, prisma } = setup();
    prisma.shop.findFirst.mockResolvedValue({ email: '  ' });
    expect((await svc.resolveRelay('co-1')).sender?.replyTo).toBe('owner@ramraj.test');
  });

  it('uses the Reply-To and display name the workspace chose in its email settings', async () => {
    const { svc, prisma } = setup();
    const findUnique = prisma.systemSetting.findUnique as jest.Mock;
    const original = findUnique.getMockImplementation();
    prisma.systemSetting.findUnique = jest.fn(async (args: { where: { key: string } }) =>
      args.where.key === 'email_notifications_config_v1:company:co-1'
        ? { value: { sender: { replyTo: 'Accounts@Ramraj.test', displayName: 'Ramraj Cotton Billing' } } }
        : original ? original(args) : null,
    ) as never;
    expect((await svc.resolveRelay('co-1')).sender).toMatchObject({ fromName: 'Ramraj Cotton Billing', replyTo: 'accounts@ramraj.test' });
  });

  it('ignores a Reply-To that is not an address, and keeps the business name', async () => {
    const { svc, prisma } = setup();
    const original = (prisma.systemSetting.findUnique as jest.Mock).getMockImplementation();
    prisma.systemSetting.findUnique = jest.fn(async (args: { where: { key: string } }) =>
      args.where.key === 'email_notifications_config_v1:company:co-1'
        ? { value: { sender: { replyTo: 'not an address', displayName: '<b>x</b>\r\nBcc: a@b.c' } } }
        : original ? original(args) : null,
    ) as never;
    const sender = (await svc.resolveRelay('co-1')).sender;
    expect(sender?.replyTo).toBe('shop@ramraj.test');
    expect(sender?.fromName).not.toMatch(/[<>\r\n]/);
  });

  it('refuses a workspace that is paused, or whose subscription has run out', async () => {
    const paused = setup();
    await paused.svc.suspendRelay('co-1', 'too many bounces', false);
    expect(await paused.svc.resolveRelay('co-1')).toEqual({ blockedKind: 'paused', blocked: expect.stringMatching(/paused/) });
    const ended = setup({ company: { ...paid, subscriptionEndsAt: new Date(Date.now() - 10 * 864e5) } });
    expect(await ended.svc.resolveRelay('co-1')).toEqual({ blockedKind: 'subscription', blocked: expect.stringMatching(/not active/) });
    expect(await setup({ company: null }).svc.resolveRelay('co-1')).toEqual({ blockedKind: 'missing', blocked: expect.stringMatching(/not found/) });
  });

  it('counts recipients against the workspace cap and gives them back when the send fails', async () => {
    const { svc, redis } = setup();
    await svc.reserveRelay(relay(), 2);
    await svc.reserveRelay(relay(), 1);
    await expect(svc.reserveRelay(relay(), 1)).rejects.toMatchObject({ status: 429 });
    // The refused send gave its own recipient back; a failed send of 3 gives all of them back.
    expect(redis!.store.get(`business-relay:sent:co-1:${workspaceMailDay()}`)).toBe(3);
    await svc.releaseRelay(relay(), 3);
    expect(redis!.store.get(`business-relay:sent:co-1:${workspaceMailDay()}`)).toBe(0);
  });

  it('stops at the platform-wide ceiling so that codes and invitations always have room', async () => {
    const { svc, redis } = setup({ env: { BUSINESS_RELAY_GLOBAL_DAILY_CAP: '4' } });
    redis!.store.set(`business-relay:sent:all:${workspaceMailDay()}`, 4);
    await expect(svc.reserveRelay(relay({ dailyCap: 100 }), 1)).rejects.toMatchObject({ status: 503 });
    expect(redis!.store.get(`business-relay:sent:co-1:${workspaceMailDay()}`)).toBe(0);
  });

  it('is not counted, or refused, by the capture sink or when the counter store is down', async () => {
    const sink = setup({ env: { MAIL_TRANSPORT: 'json' } });
    await sink.svc.reserveRelay(relay({ dailyCap: 1 }), 5);
    expect(sink.redis!.incrby).not.toHaveBeenCalled();
    const down = setup();
    down.redis!.incrby.mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(down.svc.reserveRelay(relay(), 1)).resolves.toBeUndefined();
  });

  it('lists the workspaces paused on the platform address next to the addresses, for the Control Center', async () => {
    const OTHER = '99999999-aaaa-4bbb-8ccc-dddddddddddd';
    const { svc, prisma } = setup();
    (prisma.workspaceMailAddress as Record<string, unknown>).findMany = jest.fn().mockResolvedValue([{ ...row(), company: { companyName: 'Ramraj Cotton', companyCode: 'RAM', subscriptionPlan: 'PRO' } }]);
    (prisma as Record<string, unknown>).company = { findMany: jest.fn().mockResolvedValue([{ id: OTHER, companyName: 'Other Traders', companyCode: 'OTH', subscriptionPlan: 'TRIAL' }]) };
    prisma.systemSetting.rows.set(`business_relay_pause:company:${OTHER}`, { reason: '5 of 20 bounced', pausedAt: '2027-02-06T10:00:00.000Z' });
    prisma.systemSetting.rows.set('business_relay_pause:company:co-1', { reason: 'Paused by SoftDigit: spam' });
    // A pause left by a workspace that no longer exists is not listed.
    prisma.systemSetting.rows.set('business_relay_pause:company:11111111-aaaa-4bbb-8ccc-dddddddddddd', { reason: 'gone' });
    (prisma.systemSetting as Record<string, unknown>).findMany = jest.fn(async () =>
      [...prisma.systemSetting.rows.entries()].map(([key, value]) => ({ key, value, updatedAt: new Date('2027-02-06T10:00:00Z') })),
    );
    const groupBy = jest.fn().mockResolvedValue([{ companyId: 'co-1', _sum: { sent: 3, delivered: 2, bounced: 1, complained: null } }]);
    (prisma as Record<string, unknown>).workspaceMailStats = { groupBy };
    const list = await svc.listForPlatform();
    expect(list).toHaveLength(2);
    // Every workspace's figures come from one query; one with no mail shows zeros.
    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(list[0].last7Days).toEqual({ sent: 3, delivered: 2, bounced: 1, complained: 0 });
    expect(list[1].last7Days).toEqual({ sent: 0, delivered: 0, bounced: 0, complained: 0 });
    expect(list[0]).toMatchObject({ kind: 'address', companyId: 'co-1', relayPausedReason: 'Paused by SoftDigit: spam' });
    expect(list[1]).toMatchObject({ kind: 'relay', id: `relay:${OTHER}`, status: 'SUSPENDED', companyName: 'Other Traders', plan: 'TRIAL', suspendedReason: '5 of 20 bounced', email: null });
  });

  it("pauses a workspace that has no address of its own when its bounces pile up, and says so once", async () => {
    const { svc, prisma } = (() => {
      const base = setup();
      Object.assign(base.prisma, {
        workspaceMailStats: { aggregate: jest.fn().mockResolvedValue({ _sum: { sent: 60, delivered: null, bounced: 6, complained: null } }), deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
      });
      (base.prisma.workspaceMailAddress as Record<string, unknown>).updateMany = jest.fn().mockResolvedValue({ count: 0 });
      return base;
    })();
    await expect(svc.pauseIfUnhealthy('co-1')).resolves.toMatch(/6 of 60/);
    expect(prisma.systemSetting.rows.has('business_relay_pause:company:co-1')).toBe(true);
    await expect(svc.relayPauseReason('co-1')).resolves.toMatch(/6 of 60/);
    await expect(svc.pauseIfUnhealthy('co-1')).resolves.toBeNull();
    // One resume lets both the address and the relay send again.
    await expect(svc.resume('co-1')).resolves.toBe(true);
    await expect(svc.relayPauseReason('co-1')).resolves.toBeNull();
  });
});
