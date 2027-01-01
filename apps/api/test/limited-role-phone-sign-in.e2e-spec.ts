import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';

const PASSWORD = 'Limited-Role-Pass-2026!';
const describeDb = E2E_DB_ENABLED ? describe : describe.skip;

type SignedIn = { accessToken?: string; refreshToken?: string; mfaRequired?: boolean; challengeToken?: string; emailCodeRequired?: boolean };
type Me = { onboardingStage: string; permissions: string[] };

/**
 * With the shipped two-step rule (MFA_REQUIRED_ROLES unset), a role outside it signs in to the phone app on a new phone
 * with its email and password alone, also when its permissions were widened: no code, no challenge, no set-up stage.
 */
describeDb('Phone app: password sign-in of a role without two-step (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const users: string[] = [];
  const emails = {} as Record<'manager' | 'owner', string>;
  let companyId = '';
  let savedRoles: string | undefined;
  jest.setTimeout(120_000);

  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const http = () => request(app.getHttpServer());
  const data = <T>(res: request.Response) => unwrap<T>(res.body) as T;
  const newPhone = () => ({ 'X-Client': 'mobile-app', 'X-Device-Id': `device-limited-${randomUUID()}` });
  const signIn = (email: string, phone = newPhone()) => http().post('/api/v1/auth/mobile/login').set(phone).send({ email, password: PASSWORD });

  beforeAll(async () => {
    savedRoles = process.env.MFA_REQUIRED_ROLES;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    // After the app has read its settings, so that a value from a settings file does not stay.
    delete process.env.MFA_REQUIRED_ROLES;

    const company = await asSystem(() =>
      prisma.company.create({
        data: { companyCode: `LR${tag.toUpperCase()}`, companyName: `Limited role ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 864e5) },
      }),
    );
    companyId = company.id;
    const shop = await asSystem(() =>
      prisma.shop.create({ data: { companyId, shopNumber: `LR-${tag}`, shopName: 'Limited role shop', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `lr-shop-${tag}@e2e.local` } }),
    );
    for (const [who, roleName] of [['manager', RoleName.INVENTORY_MANAGER], ['owner', RoleName.OWNER]] as const) {
      const role = await prisma.role.findFirstOrThrow({ where: { name: roleName } });
      emails[who] = `lr-${who}-${tag}@e2e.local`;
      const user = await asSystem(async () =>
        prisma.user.create({ data: { name: `Limited ${who}`, email: emails[who], passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: role.id, shopId: shop.id } }),
      );
      users.push(user.id);
    }
    const admin = await prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } });
    await asSystem(() => prisma.systemSetting.create({ data: { key: rolePermissionsKey(companyId), value: { INVENTORY_MANAGER: admin.permissions as string[] } } }));
  });

  afterAll(async () => {
    if (savedRoles === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = savedRoles;
    if (!app) return;
    await asSystem(async () => {
      await prisma.systemSetting.deleteMany({ where: { key: rolePermissionsKey(companyId) } });
      await prisma.session.deleteMany({ where: { userId: { in: users } } });
      await prisma.trustedAppDevice.deleteMany({ where: { userId: { in: users } } });
      await prisma.auditLog.deleteMany({ where: { userId: { in: users } } }).catch(() => undefined);
      await prisma.companyMembership.deleteMany({ where: { companyId } });
    });
    await deleteTestCompanies(prisma, [companyId]);
    await asSystem(() => prisma.user.deleteMany({ where: { id: { in: users } } }));
    await app.close();
  });

  it('gets tokens at once on a phone it has never used, and again on another', async () => {
    for (let phones = 0; phones < 2; phones += 1) {
      const phone = newPhone();
      const signed = data<SignedIn>(await signIn(emails.manager, phone).expect(201));
      expect(signed.accessToken).toEqual(expect.any(String));
      expect(signed.refreshToken).toEqual(expect.any(String));
      expect(signed.mfaRequired).toBeUndefined();
      expect(signed.challengeToken).toBeUndefined();
      expect(signed.emailCodeRequired).toBeUndefined();

      const me = data<Me>(await http().get('/api/v1/auth/me').set({ ...phone, Authorization: `Bearer ${signed.accessToken}` }).expect(200));
      expect(me.onboardingStage).toBe('DONE');
      expect(me.permissions).toEqual(expect.arrayContaining(['purchase_order:approve', 'audit_log:read']));
    }
  });

  it('is not so for an owner, who has to set up two-step verification first', async () => {
    const res = await signIn(emails.owner).expect(403);
    expect(res.body?.error?.code ?? res.body?.code).toBe('ONBOARDING_INCOMPLETE');
  });
});
