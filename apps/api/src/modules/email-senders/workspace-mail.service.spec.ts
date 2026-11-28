import { BadRequestException, ConflictException, ForbiddenException, HttpException } from '@nestjs/common';
import { Prisma, RoleName, SubscriptionPlan, SubscriptionStatus, WorkspaceMailStatus } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import type { ResolvedWorkspaceAddressSender } from './email-sender.constants';
import { WorkspaceMailService, workspaceMailDay } from './workspace-mail.service';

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
    expect(paused).toEqual({ blocked: expect.stringMatching(/paused/) });
    const downgraded = await setup({ address: row(), company: { ...paid, subscriptionPlan: SubscriptionPlan.TRIAL } }).svc.resolveSender('co-1');
    expect(downgraded).toEqual({ blocked: expect.stringMatching(/needs a paid plan/) });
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
