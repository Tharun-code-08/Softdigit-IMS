import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { firstValueFrom, Observable, of, throwError } from 'rxjs';
import { RequestContextStore } from '../context/request-context';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { SYSTEM_ACCESS_KEY } from '../decorators/system-access.decorator';
import type { RequestUser } from '../types/request-user';
import { TenantContext } from './tenant-context';
import { TenantRlsInterceptor } from './tenant-rls.interceptor';

const COMPANY = '11111111-1111-4111-8111-111111111111';

/** An HTTP execution context for `req`, whose handler is marked public or not, and given system access or not. */
function http(req: { user?: Partial<RequestUser> }, isPublic?: boolean, systemAccess?: string) {
  const handler = () => undefined;
  if (isPublic !== undefined) Reflect.defineMetadata(IS_PUBLIC_KEY, isPublic, handler);
  if (systemAccess !== undefined) Reflect.defineMetadata(SYSTEM_ACCESS_KEY, systemAccess, handler);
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

  it('runs a @Public route with system access only when it declares why (#239)', async () => {
    const reason = 'finds the quotation by its token, across companies';
    // Declared: sign-in, webhooks and signed links find what they need across companies.
    await expect(run(http({}, true, reason))).resolves.toEqual({ companyId: null, inRLSTx: false, systemAccess: true });
    // Not declared: no tenant and no system access, so it sees no tenant data.
    await expect(run(http({}, true))).resolves.toEqual({ companyId: null, inRLSTx: false, systemAccess: false });
    // @SystemAccess does nothing on a signed-in route.
    await expect(run(http({ user: { id: 'u1', companyId: COMPANY } }, false, reason))).resolves.toMatchObject({ companyId: COMPANY, systemAccess: false });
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
