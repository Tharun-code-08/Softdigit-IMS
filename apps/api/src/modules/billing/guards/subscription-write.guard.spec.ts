import { ForbiddenException } from '@nestjs/common';
import { SubscriptionWriteGuard } from './subscription-write.guard';

function ctx(method: string, url: string, companyId: string | null = 'c1') {
  return {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => ({ method, originalUrl: url, user: companyId ? { companyId } : undefined }) }),
  } as never;
}

describe('SubscriptionWriteGuard', () => {
  const blocked = { writeBlockReason: jest.fn().mockResolvedValue('expired'), entitlements: jest.fn().mockResolvedValue({ plan: 'TRIAL' }) };
  const active = { writeBlockReason: jest.fn().mockResolvedValue(null) };

  it('lets reads through on an expired plan', async () => {
    await expect(new SubscriptionWriteGuard(blocked as never).canActivate(ctx('GET', '/api/v1/products'))).resolves.toBe(true);
  });

  it('blocks writes on an expired plan', async () => {
    await expect(
      new SubscriptionWriteGuard(blocked as never).canActivate(ctx('POST', '/api/v1/purchase-orders')),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('names the plan in the refusal', async () => {
    await expect(new SubscriptionWriteGuard(blocked as never).canActivate(ctx('POST', '/api/v1/purchase-orders'))).rejects.toMatchObject({
      response: { code: 'SUBSCRIPTION_READ_ONLY', message: 'expired', details: { plan: 'TRIAL' } },
    });
  });

  it('keeps billing, auth and exports writable', async () => {
    const guard = new SubscriptionWriteGuard(blocked as never);
    for (const url of ['/api/v1/billing/upgrade', '/api/v1/auth/logout', '/api/v1/backups/jobs']) {
      await expect(guard.canActivate(ctx('POST', url))).resolves.toBe(true);
    }
  });

  it('keeps confirming it is you, the own mobile number and account deletion writable, and no other /me address', async () => {
    const guard = new SubscriptionWriteGuard(blocked as never);
    for (const url of ['/api/v1/me/step-up/challenge', '/api/v1/me/step-up/verify', '/api/v1/me/phone/start', '/api/v1/me/phone/change/verify', '/api/v1/me/account-deletion']) {
      await expect(guard.canActivate(ctx('POST', url))).resolves.toBe(true);
    }
    await expect(guard.canActivate(ctx('DELETE', '/api/v1/me/phone'))).resolves.toBe(true);
    for (const url of ['/api/v1/me/preferences/sidebar', '/api/v1/me/phones', '/api/v1/me/account-deletions']) {
      await expect(guard.canActivate(ctx('PUT', url))).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it('keeps the sign-up steps writable: an unpaid placeholder workspace reads as an ended trial', async () => {
    const guard = new SubscriptionWriteGuard(blocked as never);
    for (const url of ['/api/v1/welcome/quote', '/api/v1/welcome/checkout', '/api/v1/welcome/payment/verify', '/api/v1/welcome/trial/start']) {
      await expect(guard.canActivate(ctx('POST', url))).resolves.toBe(true);
    }
    await expect(guard.canActivate(ctx('POST', '/api/v1/welcome-kits'))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('B6.2a: lets an API key be revoked on an expired plan, but not created', async () => {
    const guard = new SubscriptionWriteGuard(blocked as never);
    await expect(guard.canActivate(ctx('POST', '/api/v1/api-access/keys/7c0e6d2a-1111-4222-8333-944444444444/revoke'))).resolves.toBe(true);
    await expect(guard.canActivate(ctx('POST', '/api/v1/api-access/keys'))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(guard.canActivate(ctx('POST', '/api/v1/api-access/keys/x/revoke/more'))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets a user be switched off and an invitation be cancelled on an expired plan, and nothing else about users', async () => {
    const guard = new SubscriptionWriteGuard(blocked as never);
    const id = '7c0e6d2a-1111-4222-8333-944444444444';
    await expect(guard.canActivate(ctx('POST', `/api/v1/users/${id}/switch-off`))).resolves.toBe(true);
    await expect(guard.canActivate(ctx('DELETE', `/api/v1/users/invitations/${id}`))).resolves.toBe(true);
    const others = [['PATCH', id], ['DELETE', id], ['PUT', `${id}/shop-access`], ['POST', ''], ['POST', 'invite'], ['POST', 'switch-off'], ['POST', `${id}/switch-off/more`], ['POST', 'invitations'], ['PATCH', 'roles/SALES/permissions']];
    for (const [method, path] of others) {
      await expect(guard.canActivate(ctx(method, `/api/v1/users${path && `/${path}`}`))).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it('lets a login be blocked and a phone be signed out on an expired plan, and nothing else about logins', async () => {
    const guard = new SubscriptionWriteGuard(blocked as never);
    const [employee, phone] = ['7c0e6d2a-1111-4222-8333-944444444444', '7c0e6d2a-1111-4222-8333-955555555555'];
    for (const path of [`${employee}/block`, `${employee}/phones/${phone}/sign-out`]) {
      await expect(guard.canActivate(ctx('POST', `/api/v1/staff-logins/${path}`))).resolves.toBe(true);
    }
    for (const path of ['invite', `${employee}/unblock`, `${employee}/phones/${phone}/approve`, `${employee}/phones/${phone}/sign-out/more`]) {
      await expect(guard.canActivate(ctx('POST', `/api/v1/staff-logins/${path}`))).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it('lets the file of an employee be opened and the list be exported on an expired plan, but no file added, changed or deleted', async () => {
    const guard = new SubscriptionWriteGuard(blocked as never);
    const documents = '/api/v1/employees/7c0e6d2a-1111-4222-8333-944444444444/documents';
    const one = `${documents}/7c0e6d2a-1111-4222-8333-955555555555`;
    for (const url of [`${one}/open`, '/api/v1/employees/exported']) await expect(guard.canActivate(ctx('POST', url))).resolves.toBe(true);
    for (const [method, url] of [['POST', documents], ['PATCH', one], ['POST', `${one}/delete`], ['POST', `${one}/open/more`]]) {
      await expect(guard.canActivate(ctx(method, url))).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  describe('check-ins of staff', () => {
    const punches = '/api/v1/hr/me/punches';
    const one = `${punches}/7c0e6d2a-1111-4222-8333-944444444444`;
    const after = (endedLately: boolean) => new SubscriptionWriteGuard({ ...blocked, endedLately: jest.fn().mockResolvedValue(endedLately) } as never);

    it('are taken with their photos while the plan has ended lately, and not after that', async () => {
      for (const url of [punches, `${punches}?x=1`, `${one}/photo`]) {
        await expect(after(true).canActivate(ctx('POST', url))).resolves.toBe(true);
        await expect(after(false).canActivate(ctx('POST', url))).rejects.toMatchObject({ response: { code: 'SUBSCRIPTION_READ_ONLY' } });
      }
    });

    it('and nothing else is', async () => {
      const others = [
        ['DELETE', one], ['PATCH', punches], ['POST', one], ['POST', `${one}/photo/more`], ['POST', `${punches}-more`],
        ['POST', '/api/v1/hr/me/corrections'], ['POST', '/api/v1/hr/me/leave'], ['POST', '/api/v1/hr/me/permission'], ['POST', '/api/v1/hr/me/notice/answers'], ['POST', '/api/v1/employees'],
      ];
      for (const [method, url] of others) await expect(after(true).canActivate(ctx(method, url))).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  it('allows writes on an active plan and for requests without a company', async () => {
    await expect(new SubscriptionWriteGuard(active as never).canActivate(ctx('POST', '/api/v1/products'))).resolves.toBe(true);
    await expect(
      new SubscriptionWriteGuard(blocked as never).canActivate(ctx('POST', '/api/v1/quotation-portal/x', null)),
    ).resolves.toBe(true);
  });
});
