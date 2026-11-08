import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { firstValueFrom, Observable, of, throwError } from 'rxjs';
import { RequestContextStore } from '../context/request-context';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import type { RequestUser } from '../types/request-user';
import { TenantContext } from './tenant-context';
import { TenantRlsInterceptor } from './tenant-rls.interceptor';

const COMPANY = '11111111-1111-4111-8111-111111111111';

/** An HTTP execution context for `req`, whose handler is marked public or not. */
function http(req: { user?: Partial<RequestUser> }, isPublic?: boolean) {
  const handler = () => undefined;
  if (isPublic !== undefined) Reflect.defineMetadata(IS_PUBLIC_KEY, isPublic, handler);
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => handler,
    getClass: () => class Controller {},
  } as unknown as ExecutionContext;
}

/** A handler that reports the tenant context it runs in, as a route's service would see it. */
const seesContext: CallHandler = { handle: () => new Observable((s) => { s.next(TenantContext.get()); s.complete(); }) };

describe('TenantRlsInterceptor', () => {
  const interceptor = new TenantRlsInterceptor(new Reflector());
  const run = (ctx: ExecutionContext, next: CallHandler = seesContext) => firstValueFrom(interceptor.intercept(ctx, next));

  it("runs an authenticated request as the user's company, under RLS", async () => {
    await expect(run(http({ user: { id: 'u1', companyId: COMPANY } }))).resolves.toEqual({ companyId: COMPANY, inRLSTx: false, systemAccess: false });
  });

  it('gives a request without a company (signed out, or a platform-wide user) no tenant and no system access', async () => {
    await expect(run(http({}))).resolves.toEqual({ companyId: null, inRLSTx: false, systemAccess: false });
    await expect(run(http({ user: { id: 'platform', companyId: null } }))).resolves.toEqual({ companyId: null, inRLSTx: false, systemAccess: false });
  });

  it('runs a @Public route with system access, with or without a signed-in user', async () => {
    // Public routes (sign-in, webhooks, signed links) have no tenant of their own and must scope by
    // what they are given. Changing this is a decision for #239, so this test records it.
    await expect(run(http({}, true))).resolves.toEqual({ companyId: null, inRLSTx: false, systemAccess: true });
    await expect(run(http({ user: { id: 'u1', companyId: COMPANY } }, true))).resolves.toMatchObject({ companyId: COMPANY, systemAccess: true });
    await expect(run(http({ user: { id: 'u1', companyId: COMPANY } }, false))).resolves.toMatchObject({ systemAccess: false });
  });

  it('keeps the context for the whole response, including work the handler finishes later', async () => {
    const later: CallHandler = {
      handle: () => new Observable((s) => { setTimeout(() => { s.next(TenantContext.get()?.companyId); s.complete(); }, 5); }),
    };
    await expect(run(http({ user: { id: 'u1', companyId: COMPANY } }), later)).resolves.toBe(COMPANY);
    // Nothing leaks out of the request.
    expect(TenantContext.get()).toBeUndefined();
  });

  it("passes the handler's errors through", async () => {
    const failing: CallHandler = { handle: () => throwError(() => new Error('boom')) };
    await expect(run(http({ user: { id: 'u1', companyId: COMPANY } }), failing)).rejects.toThrow('boom');
  });

  it('records the actor on the request context, for audit and outbox writes', async () => {
    const store = { requestId: 'r1' } as Parameters<typeof RequestContextStore.run>[0];
    await RequestContextStore.run(store, () =>
      run(http({ user: { id: 'u1', companyId: COMPANY, shopId: 's1', supportSessionId: 'support-1' } }), { handle: () => of(null) }),
    );
    expect(store).toMatchObject({ requestId: 'r1', userId: 'u1', shopId: 's1', supportSessionId: 'support-1' });
    // Signed out: nothing is recorded.
    const anonymous = { requestId: 'r2' } as Parameters<typeof RequestContextStore.run>[0];
    await RequestContextStore.run(anonymous, () => run(http({}), { handle: () => of(null) }));
    expect(anonymous).toEqual({ requestId: 'r2' });
  });
});
