import { RoleName } from '@prisma/client';
import { CLOSED_ON_REQUEST_REASON } from '../../common/auth/account-deletion';
import type { RequestUser } from '../../common/types/request-user';
import { AccountDeletionService, DELETION_LINK_ANSWER, explainDeletion } from './account-deletion.service';

const membership = (companyId: string, role: RoleName) => ({ companyId, status: 'ACTIVE', role: { name: role }, company: { companyName: `Company ${companyId}` } });
const me = { id: 'u1', onboardingStage: 'DONE' } as unknown as RequestUser;

function setup(opts: { role?: RoleName; otherOwners?: number; open?: object | null; companies?: object[] } = {}) {
  const prisma = {
    user: {
      findUniqueOrThrow: jest.fn(async () => ({ email: 'a@x.test', memberships: [membership('c1', opts.role ?? RoleName.OWNER)] })),
      findUnique: jest.fn(async () => ({ name: 'Asha', email: 'a@x.test', deletedAt: null })),
      findFirst: jest.fn(async () => null),
      count: jest.fn(async () => opts.otherOwners ?? 0),
    },
    companyMembership: { findMany: jest.fn(async () => [{ user: { email: 'a@x.test' } }]) },
    company: { findMany: jest.fn(async () => opts.companies ?? [{ id: 'c1', companyName: 'Company c1', companyCode: 'C1', suspendedAt: null, suspendedReason: null }]), updateMany: jest.fn() },
    accountDeletionRequest: {
      findFirst: jest.fn(async () => opts.open ?? null),
      findUnique: jest.fn(async () => opts.open ?? null),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    $transaction: jest.fn(),
  };
  const auth = { revokeAllForCompany: jest.fn(), endEverySession: jest.fn() };
  const mail = { isConfigured: jest.fn(() => true), sendPlatformMail: jest.fn(async () => ({})) };
  const redis = { incr: jest.fn(async () => 1), expire: jest.fn(), set: jest.fn() };
  const config = { get: jest.fn(() => undefined), getOrThrow: jest.fn(() => 'secret') };
  const service = new AccountDeletionService(prisma as never, config as never, auth as never, { clearWriteBlockCache: jest.fn() } as never, mail as never, { log: jest.fn() } as never, redis as never);
  return { service, prisma, auth, mail, redis };
}

describe('Account deletion', () => {
  it('says a sole owner’s workspace closes, and that a co-owner only leaves', async () => {
    await expect(setup().service.plan('u1')).resolves.toMatchObject({ scope: 'WORKSPACE', closes: [{ companyId: 'c1' }], leaves: [], refusal: null });
    await expect(setup({ otherOwners: 1 }).service.plan('u1')).resolves.toMatchObject({ scope: 'LOGIN', closes: [], leaves: [{ companyId: 'c1' }] });
    await expect(setup({ role: RoleName.INVENTORY_MANAGER }).service.plan('u1')).resolves.toMatchObject({ scope: 'LOGIN', closes: [] });
    const words = explainDeletion({ scope: 'WORKSPACE', closes: [{ companyId: 'c1', name: 'Asha Traders' }], leaves: [], refusal: null });
    expect(words.whatHappens[0]).toContain('Asha Traders closes as soon as you ask');
    expect(words.whatIsKept.join(' ')).toContain('72 months');
  });

  it('does not close a workspace from a session that cannot confirm who is holding it', async () => {
    const { service, prisma, auth } = setup();
    await expect(service.request(me, {})).rejects.toMatchObject({ response: { code: 'ACCOUNT_DELETION_PHONE_ONLY' } });
    await expect(service.request({ ...me, appDeviceId: 'phone-1' }, {})).rejects.toMatchObject({ response: { code: 'STEP_UP_REQUIRED' } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(auth.revokeAllForCompany).not.toHaveBeenCalled();
  });

  it('refuses somebody acting for the person', async () => {
    const { service } = setup();
    await expect(service.describe({ ...me, supportSessionId: 's1' })).rejects.toThrow('Only the person');
  });

  it('cannot be cancelled once it has closed a workspace', async () => {
    const closed = [{ id: 'c1', companyName: 'Company c1', companyCode: 'C1', suspendedAt: new Date(), suspendedReason: CLOSED_ON_REQUEST_REASON }];
    const { service, prisma } = setup({ open: { id: 'r1', userId: 'u1', scope: 'WORKSPACE', companyIds: ['c1'], status: 'PENDING' }, companies: closed });
    await expect(service.cancel(me)).rejects.toMatchObject({ response: { code: 'ACCOUNT_DELETION_CLOSED' } });
    expect(prisma.accountDeletionRequest.updateMany).not.toHaveBeenCalled();
  });

  it('erases nothing for an app request whose workspace was opened again', async () => {
    const { service, auth } = setup({ open: { id: 'r1', userId: 'u1', scope: 'WORKSPACE', source: 'APP', companyIds: ['c1'], status: 'PENDING' } });
    await expect(service.complete('r1', 'admin@x.test', 'Asked for')).rejects.toThrow('opened again');
    expect(auth.endEverySession).not.toHaveBeenCalled();
  });

  it('answers the website the same for an address with no account, and writes to nobody', async () => {
    const { service, mail, redis } = setup();
    await expect(service.emailLink('nobody@x.test')).resolves.toEqual({ message: DELETION_LINK_ANSWER });
    expect(redis.set).not.toHaveBeenCalled();
    expect(mail.sendPlatformMail).not.toHaveBeenCalled();
  });

  const asked = { id: 'r1', userId: 'u1', scope: 'LOGIN', source: 'WEB', companyIds: [], status: 'PENDING' };

  it('leaves the workspaces only after the person is erased, so a run again still finds everyone', async () => {
    const { service, prisma } = setup({ open: asked, otherOwners: 1 });
    Object.assign(prisma, { userChannelLink: { findMany: jest.fn(async () => []) } });
    const memberships = prisma.companyMembership.findMany.mockResolvedValue([{ companyId: 'c1' }] as never);
    prisma.$transaction.mockRejectedValueOnce(new Error('database away'));

    await expect(service.complete('r1', 'admin@x.test', 'Asked for')).rejects.toThrow('database away');
    expect(memberships).not.toHaveBeenCalled();

    await expect(service.complete('r1', 'admin@x.test', 'Asked for')).resolves.toMatchObject({ loginsErased: 1 });
    // The failed erasure, then the erasure and leaving the one workspace.
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
  });

  it('erases the person who asked after the others of the closing workspace', async () => {
    const shut = [{ id: 'c1', companyName: 'Company c1', companyCode: 'C1', suspendedAt: new Date(), suspendedReason: CLOSED_ON_REQUEST_REASON }];
    const { service, prisma, auth } = setup({ open: { id: 'r1', userId: 'u1', scope: 'WORKSPACE', source: 'APP', companyIds: ['c1'], status: 'PENDING' }, companies: shut });
    // The plan's check of who is in it, then its members, then who of them also works elsewhere.
    prisma.companyMembership.findMany
      .mockResolvedValueOnce([{ user: { email: 'a@x.test' } }])
      .mockResolvedValueOnce([{ userId: 'u1' }, { userId: 'u2' }] as never)
      .mockResolvedValueOnce([] as never);
    auth.endEverySession.mockRejectedValue(new Error('database away'));

    await expect(service.complete('r1', 'admin@x.test', 'Asked for')).rejects.toThrow('database away');
    expect(auth.endEverySession.mock.calls[0]).toEqual(['u2']);
  });

  it('matches an address as it is written: "_" in it is not a wildcard', async () => {
    const { service, prisma } = setup({ open: asked, otherOwners: 1 });
    await service.emailLink('A_b@x.test');
    expect(prisma.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { email: 'a_b@x.test', deletedAt: null } }));

    Object.assign(prisma, { userChannelLink: { findMany: jest.fn(async () => []) } });
    prisma.user.findUnique.mockResolvedValue({ name: 'Asha', email: 'a_b@x.test', deletedAt: null });
    prisma.companyMembership.findMany.mockResolvedValue([] as never);
    // Every table of the erasure, keeping what each call asked for.
    const calls = new Map<string, unknown>();
    const table = (name: string) => new Proxy({}, { get: (_t, op: string) => async (args: unknown) => (calls.set(`${name}.${op}`, args), op === 'findMany' ? [] : {}) });
    const tx = new Proxy({}, { get: (_t, name: string) => table(name) });
    prisma.$transaction.mockImplementation((async (work: (db: unknown) => unknown) => work(tx)) as never);

    await service.complete('r1', 'admin@x.test', 'Asked for');
    expect(calls.get('signupVerification.deleteMany')).toEqual({ where: { email: 'a_b@x.test' } });
    expect(calls.get('userInvitation.deleteMany')).toEqual({ where: { email: 'a_b@x.test' } });
  });
});
