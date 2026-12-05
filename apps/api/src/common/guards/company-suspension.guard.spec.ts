import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { clearSuspensionCache } from '../auth/company-suspension';
import { CompanySuspensionGuard } from './company-suspension.guard';

const ctx = (req: Record<string, unknown>, type = 'http') =>
  ({ getType: () => type, getHandler: () => null, getClass: () => null, switchToHttp: () => ({ getRequest: () => req }) }) as unknown as ExecutionContext;

describe('CompanySuspensionGuard', () => {
  const suspended = { suspendedAt: new Date(), isActive: true };
  const make = (row: unknown, isPublic = false) => {
    const findUnique = jest.fn().mockResolvedValue(row);
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(isPublic) } as unknown as Reflector;
    return { guard: new CompanySuspensionGuard(reflector, { company: { findUnique } } as never), findUnique };
  };
  beforeEach(() => clearSuspensionCache());

  it('refuses a request into a suspended company (access token or API key alike)', async () => {
    const { guard } = make(suspended);
    await expect(guard.canActivate(ctx({ path: '/api/v1/products', user: { companyId: 'c1' } }))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(guard.canActivate(ctx({ path: '/api/v1/products', user: { companyId: 'c1', apiKeyId: 'k' } }))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets an open company through', async () => {
    const { guard } = make({ suspendedAt: null, isActive: true });
    await expect(guard.canActivate(ctx({ path: '/api/v1/products', user: { companyId: 'c2' } }))).resolves.toBe(true);
  });

  it('exempts public routes, non-HTTP, requests with no company, support sessions and logout, without a lookup', async () => {
    const { guard, findUnique } = make(suspended);
    await expect(guard.canActivate(ctx({ path: '/x', user: { companyId: 'c3' } }, 'rpc'))).resolves.toBe(true);
    await expect(guard.canActivate(ctx({ path: '/api/v1/products', user: {} }))).resolves.toBe(true);
    await expect(guard.canActivate(ctx({ path: '/api/v1/products' }))).resolves.toBe(true);
    await expect(guard.canActivate(ctx({ path: '/api/v1/products', user: { companyId: 'c3', supportSessionId: 's' } }))).resolves.toBe(true);
    await expect(guard.canActivate(ctx({ path: '/api/v1/auth/logout', user: { companyId: 'c3' } }))).resolves.toBe(true);
    await expect(guard.canActivate(ctx({ path: '/api/v1/auth/mobile/logout', user: { companyId: 'c3' } }))).resolves.toBe(true);
    expect(findUnique).not.toHaveBeenCalled();
    const pub = make(suspended, true);
    await expect(pub.guard.canActivate(ctx({ path: '/api/v1/products', user: { companyId: 'c3' } }))).resolves.toBe(true);
    // A look-alike path is not exempt.
    await expect(guard.canActivate(ctx({ path: '/api/v1/auth/logoutx', user: { companyId: 'c3' } }))).rejects.toBeInstanceOf(ForbiddenException);
  });
});
