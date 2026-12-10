import { audienceWhere, AudienceTooLargeError, MarketingAudienceService } from './marketing-audience.service';
import { MARKETING_MAX_AUDIENCE } from './marketing.constants';

/** Mail plan 3.1: who a campaign may go to. The rule is in the query, so these read the query. */
describe('audienceWhere', () => {
  it('asks for a person who opted in, is active, and is not deleted', () => {
    expect(audienceWhere('all')).toMatchObject({ marketingOptIn: true, isActive: true, deletedAt: null });
  });

  it('needs an active seat in a live, unsuspended workspace of the segment', () => {
    expect(audienceWhere('all').memberships).toEqual({ some: { status: 'ACTIVE', company: { isActive: true, suspendedAt: null } } });
    expect(audienceWhere('trial').memberships).toEqual({ some: { status: 'ACTIVE', company: { isActive: true, suspendedAt: null, subscriptionPlan: 'TRIAL' } } });
    expect(audienceWhere('paid').memberships).toEqual({ some: { status: 'ACTIVE', company: { isActive: true, suspendedAt: null, subscriptionPlan: { in: ['PRO', 'PLUS'] } } } });
  });

  it('leaves out anyone who is in ANY active workspace that opted out of platform marketing', () => {
    expect(audienceWhere('all').NOT).toEqual({ memberships: { some: { status: 'ACTIVE', company: { platformMarketingOptOut: true } } } });
  });

  it('keeps the rule when a caller narrows to one person (the check made again just before each send)', () => {
    const where = audienceWhere('all', { id: 'u1' });
    expect(where).toMatchObject({ id: 'u1', marketingOptIn: true, isActive: true, deletedAt: null });
    expect(where.NOT).toBeDefined();
    // A caller cannot weaken the rule by passing its own opt-in or exclusion.
    expect(audienceWhere('all', { marketingOptIn: false, NOT: undefined })).toMatchObject({ marketingOptIn: true });
    expect(audienceWhere('all', { marketingOptIn: false, NOT: undefined }).NOT).toBeDefined();
  });
});

describe('MarketingAudienceService.resolve', () => {
  const user = (n: number, email = `p${n}@example.com`) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, email });

  function setup(pages: Array<Array<{ id: string; email: string }>>, suppressed: string[] = []) {
    const prisma = {
      user: { findMany: jest.fn(async () => pages.shift() ?? []), count: jest.fn(async () => 1) },
      emailSuppression: { findMany: jest.fn(async ({ where }: { where: { email: { in: string[] } } }) => where.email.in.filter((e) => suppressed.includes(e)).map((email) => ({ email }))) },
    };
    return { service: new MarketingAudienceService(prisma as never), prisma };
  }

  it('leaves out an address on the suppression list, and lowercases the rest', async () => {
    const { service } = setup([[user(1, 'Priya@Example.com'), user(2, 'bounced@example.com'), user(3)]], ['bounced@example.com']);
    await expect(service.resolve('all')).resolves.toEqual([
      { id: user(1).id, email: 'priya@example.com' },
      { id: user(3).id, email: 'p3@example.com' },
    ]);
  });

  it('reads the query it is meant to read, in pages by id', async () => {
    const { service, prisma } = setup([[user(1)]]);
    await service.resolve('trial');
    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: audienceWhere('trial'), orderBy: { id: 'asc' } }));
  });

  it('refuses an audience that is too large rather than send half of it', async () => {
    const big = Array.from({ length: 500 }, (_, i) => user(i + 1, `p${i}@example.com`));
    const pages = Array.from({ length: Math.ceil(MARKETING_MAX_AUDIENCE / 500) + 1 }, (_, p) => big.map((u, i) => ({ id: `${p}-${i}`, email: `${p}-${u.email}` })));
    await expect(setup(pages).service.resolve('all')).rejects.toBeInstanceOf(AudienceTooLargeError);
  });

  it('says whether one person is still reachable', async () => {
    const { service, prisma } = setup([]);
    await expect(service.isEligible('u1', 'all')).resolves.toBe(true);
    expect(prisma.user.count).toHaveBeenCalledWith({ where: audienceWhere('all', { id: 'u1' }) });
    prisma.user.count.mockResolvedValueOnce(0);
    await expect(service.isEligible('u1', 'all')).resolves.toBe(false);
  });
});
