import { BadRequestException, ConflictException, ForbiddenException, UseGuards, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of, throwError } from 'rxjs';
import { PlatformAdminGuard } from './platform-admin.guard';
import { outcomeFor, PlatformAuditOutcomeInterceptor } from './platform-audit-outcome.interceptor';

@UseGuards(PlatformAdminGuard)
class PlatformThing {
  change() {}
}
class TenantThing {
  change() {}
}

function ctx(cls: new () => { change(): void }, req: Record<string, unknown>): ExecutionContext {
  return { getType: () => 'http', getHandler: () => cls.prototype.change, getClass: () => cls, switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
}

const admin = { id: '11111111-1111-4111-8111-111111111111', email: 'admin@platform.test' };
const companyId = '22222222-2222-4222-8222-222222222222';

function setup() {
  const create = jest.fn().mockResolvedValue({});
  return { create, interceptor: new PlatformAuditOutcomeInterceptor(new Reflector(), { platformAuditLog: { create } } as any) };
}

const flush = () => new Promise((r) => setImmediate(r));

describe('PlatformAuditOutcomeInterceptor', () => {
  it('maps 401 and 403 to denied and everything else to failed, with the error code', () => {
    expect(outcomeFor(new ForbiddenException({ code: 'X', message: 'no' }))).toEqual({ outcome: 'denied', status: 403, code: 'X' });
    expect(outcomeFor(new ConflictException({ code: 'INCIDENT_CHANGED', message: 'm' }))).toEqual({ outcome: 'failed', status: 409, code: 'INCIDENT_CHANGED' });
    expect(outcomeFor(new Error('boom'))).toEqual({ outcome: 'failed', status: 500, code: null });
  });

  it('records a failed platform change with route, status, code and reason, but not the body or the message', async () => {
    const { create, interceptor } = setup();
    const req = { method: 'POST', user: admin, route: { path: '/api/v1/platform/tenants/:companyId/suspend' }, params: { companyId }, body: { reason: 'Unpaid for 3 months', secret: 'hunter2' } };
    const err = new BadRequestException({ code: 'CONFIRM_CODE', message: 'The code you typed was hunter2' });
    await expect(lastValueFrom(interceptor.intercept(ctx(PlatformThing, req), { handle: () => throwError(() => err) }))).rejects.toBe(err);
    await flush();
    const data = create.mock.calls[0][0].data;
    expect(data).toMatchObject({ userId: admin.id, platformAction: 'platform_request_failed', outcome: 'failed', entityType: 'PlatformRoute', entityId: 'POST /api/v1/platform/tenants/:companyId/suspend', companyId, reason: 'Unpaid for 3 months', newValues: { status: 400, code: 'CONFIRM_CODE' } });
    expect(JSON.stringify(data)).not.toContain('hunter2');
  });

  it('records nothing for reads, successes, or routes without the platform guard', async () => {
    const { create, interceptor } = setup();
    const fail = { handle: () => throwError(() => new BadRequestException('x')) };
    await expect(lastValueFrom(interceptor.intercept(ctx(PlatformThing, { method: 'GET', user: admin }), fail))).rejects.toBeDefined();
    await expect(lastValueFrom(interceptor.intercept(ctx(TenantThing, { method: 'POST', user: admin }), fail))).rejects.toBeDefined();
    await expect(lastValueFrom(interceptor.intercept(ctx(PlatformThing, { method: 'POST', user: admin }), { handle: () => of({ ok: true }) }))).resolves.toEqual({ ok: true });
    await flush();
    expect(create).not.toHaveBeenCalled();
  });
});
