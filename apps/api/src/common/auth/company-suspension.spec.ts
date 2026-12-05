import { ForbiddenException } from '@nestjs/common';
import {
  assertCompanyOpen,
  clearSuspensionCache,
  isCompanySuspended,
  lastUsableCompanyId,
  SUSPENSION_CACHE_MS,
  WORKSPACE_SUSPENDED,
} from './company-suspension';

const companyDb = (row: { suspendedAt: Date | null; isActive: boolean } | null) => {
  const findUnique = jest.fn().mockResolvedValue(row);
  return { db: { company: { findUnique } } as never, findUnique };
};

describe('company suspension', () => {
  beforeEach(() => clearSuspensionCache());

  it('is closed when suspended by an admin or deleted, open otherwise', async () => {
    expect(await isCompanySuspended(companyDb({ suspendedAt: new Date(), isActive: true }).db, 'a')).toBe(true);
    expect(await isCompanySuspended(companyDb({ suspendedAt: null, isActive: false }).db, 'b')).toBe(true);
    expect(await isCompanySuspended(companyDb({ suspendedAt: null, isActive: true }).db, 'c')).toBe(false);
    // An unknown company is not "suspended": membership checks refuse it elsewhere.
    expect(await isCompanySuspended(companyDb(null).db, 'd')).toBe(false);
  });

  it('caches per company for the cache window, and the cache can be cleared', async () => {
    const { db, findUnique } = companyDb({ suspendedAt: null, isActive: true });
    const t0 = 1_000_000;
    await isCompanySuspended(db, 'x', t0);
    await isCompanySuspended(db, 'x', t0 + SUSPENSION_CACHE_MS - 1);
    expect(findUnique).toHaveBeenCalledTimes(1);
    await isCompanySuspended(db, 'x', t0 + SUSPENSION_CACHE_MS);
    expect(findUnique).toHaveBeenCalledTimes(2);
    clearSuspensionCache('x');
    await isCompanySuspended(db, 'x', t0 + SUSPENSION_CACHE_MS + 1);
    expect(findUnique).toHaveBeenCalledTimes(3);
  });

  it('assertCompanyOpen throws 403 WORKSPACE_SUSPENDED for a closed company and ignores a missing id', async () => {
    const closed = companyDb({ suspendedAt: new Date(), isActive: true });
    const err = await assertCompanyOpen(closed.db, 'y').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect((err as ForbiddenException).getResponse()).toMatchObject({ statusCode: 403, code: WORKSPACE_SUSPENDED });
    await expect(assertCompanyOpen(closed.db, null)).resolves.toBeUndefined();
    expect(closed.findUnique).toHaveBeenCalledTimes(1);
  });

  describe('lastUsableCompanyId', () => {
    const membershipDb = (open: { companyId: string } | null, any: { companyId: string } | null) => {
      const findFirst = jest.fn().mockResolvedValueOnce(open).mockResolvedValueOnce(any);
      return { db: { companyMembership: { findFirst, updateMany: jest.fn() } } as never, findFirst };
    };

    it('returns the most recent open workspace', async () => {
      const { db, findFirst } = membershipDb({ companyId: 'open' }, null);
      expect(await lastUsableCompanyId(db, 'u')).toBe('open');
      expect(findFirst.mock.calls[0][0].where).toMatchObject({ userId: 'u', status: 'ACTIVE', company: { suspendedAt: null, isActive: true } });
    });

    it('refuses when every workspace is closed, and returns null when there is none', async () => {
      await expect(lastUsableCompanyId(membershipDb(null, { companyId: 'closed' }).db, 'u')).rejects.toBeInstanceOf(ForbiddenException);
      expect(await lastUsableCompanyId(membershipDb(null, null).db, 'u')).toBeNull();
    });
  });
});
