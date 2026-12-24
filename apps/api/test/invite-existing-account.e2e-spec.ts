import { createHash, randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { CSRF_COOKIE_NAME } from '../src/common/guards/csrf.guard';
import { PrismaService } from '../src/prisma/prisma.service';
import { MailService } from '../src/common/mail/mail.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';

type Company = { companyId: string; shopId: string; ownerEmail: string; ownerId: string };
type SessionUser = { companyId: string | null; role: string; workspaces?: Array<{ companyId: string; active: boolean }> };
type Session = { accessToken: string; cookieHeader: string; csrf: string; user: SessionUser };

/**
 * Multi-workspace slice 4d over real HTTP: someone who already works in company A is invited
 * to B, sees that they should sign in, joins B with the invitation's role while signed in, and
 * lands in B with both workspaces listed. The invitation works once and only for its email.
 */
describe('Invitations for existing accounts (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let a: Company;
  let b: Company;
  const password = 'Mw-Invite-Pass-2026!';
  const personEmail = `inv-person-${randomUUID().slice(0, 8)}@e2e.local`;
  const created: string[] = [];
  const hash = (token: string) => createHash('sha256').update(token).digest('hex');
  jest.setTimeout(120_000);

  const cookiesOf = (res: request.Response) => {
    const jar = ((res.get('Set-Cookie') as string[] | undefined) ?? []).map((c) => c.split(';')[0]);
    const csrf = jar.find((c) => c.startsWith(`${CSRF_COOKIE_NAME}=`))?.split('=').slice(1).join('=') ?? '';
    return { header: jar.join('; '), csrf: decodeURIComponent(csrf) };
  };
  const signIn = async (email: string): Promise<Session> => {
    const res = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password }).expect(201);
    const { header, csrf } = cookiesOf(res);
    const data = unwrap<{ accessToken: string; user: SessionUser }>(res.body) as { accessToken: string; user: SessionUser };
    return { accessToken: data.accessToken, cookieHeader: header, csrf, user: data.user };
  };
  const join = (session: Session, token: string) =>
    request(app.getHttpServer())
      .post('/api/v1/auth/invite/join')
      .set('Authorization', `Bearer ${session.accessToken}`)
      .set('Cookie', session.cookieHeader)
      .set('X-CSRF-Token', session.csrf)
      .send({ token });
  const invitation = async (email: string, roleName: RoleName) => {
    const token = randomUUID() + randomUUID();
    const role = await prisma.role.findFirstOrThrow({ where: { name: roleName } });
    await prisma.userInvitation.create({ data: { email, roleId: role.id, shopId: b.shopId, invitedById: b.ownerId, tokenHash: hash(token), expiresAt: new Date(Date.now() + 864e5) } });
    return token;
  };

  const createCompany = async (): Promise<Company> => {
    const tag = randomUUID().slice(0, 8).toUpperCase();
    const owner = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    const company = await prisma.company.create({ data: { companyCode: `IV-${tag}`, companyName: `Invite ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 864e5) } });
    created.push(company.id);
    const shop = await prisma.shop.create({ data: { companyId: company.id, shopNumber: `IV-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `iv-${tag.toLowerCase()}@e2e.local` } });
    const ownerEmail = `iv-owner-${tag.toLowerCase()}@e2e.local`;
    const user = await prisma.user.create({ data: { name: `Owner ${tag}`, email: ownerEmail, passwordHash: await bcrypt.hash(password, 4), roleId: owner.id, shopId: shop.id } });
    return { companyId: company.id, shopId: shop.id, ownerEmail, ownerId: user.id };
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    a = await createCompany();
    b = await createCompany();
    const admin = await prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } });
    await prisma.user.create({ data: { name: 'Invited person', email: personEmail, passwordHash: await bcrypt.hash(password, 4), roleId: admin.id, shopId: a.shopId } });
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.userInvitation.deleteMany({ where: { shop: { companyId: { in: created } } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await app.close();
  });

  it('the owner of B can invite someone who works in A', async () => {
    if (!E2E_DB_ENABLED) return;
    // No SMTP in tests: the invitation email is captured instead of sent.
    // B has no sender of its own: the invitation still goes out (from the platform address).
    const sent = jest.spyOn(app.get(MailService), 'sendTenantMailOrPlatform').mockResolvedValue(undefined as never);
    const owner = await signIn(b.ownerEmail);
    const sales = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } });
    const res = await request(app.getHttpServer())
      .post('/api/v1/users/invite')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .set('Cookie', owner.cookieHeader)
      .set('X-CSRF-Token', owner.csrf)
      .send({ email: personEmail, roleId: sales.id, shopId: b.shopId });
    expect(res.status).toBe(201);
    // Logged under its template, which keeps the invitation's text out of the log.
    expect(sent).toHaveBeenCalledWith(b.companyId, expect.objectContaining({ to: personEmail, platformReplyTo: b.ownerEmail }), { template: 'user_invite' });
  });

  it('the preview says an account exists', async () => {
    if (!E2E_DB_ENABLED) return;
    const token = await invitation(personEmail, RoleName.SALES);
    const res = await request(app.getHttpServer()).get('/api/v1/auth/invite').query({ token }).expect(200);
    expect(unwrap<{ accountExists: boolean }>(res.body)).toMatchObject({ accountExists: true });
  });

  it('signed in as someone else: refused and the invitation stays usable', async () => {
    if (!E2E_DB_ENABLED) return;
    const token = await invitation(personEmail, RoleName.SALES);
    const res = await join(await signIn(a.ownerEmail), token);
    expect(res.status).toBe(403);
    expect(await prisma.userInvitation.count({ where: { tokenHash: hash(token), consumedAt: null } })).toBe(1);
  });

  it('signed in as the invited email: joins B as sales, lands in B, keeps A', async () => {
    if (!E2E_DB_ENABLED) return;
    const token = await invitation(personEmail, RoleName.SALES);
    const session = await signIn(personEmail);
    expect(session.user.companyId).toBe(a.companyId);
    const res = await join(session, token);
    expect(res.status).toBe(201);
    const data = unwrap<{ accessToken: string; user: SessionUser }>(res.body) as { accessToken: string; user: SessionUser };
    expect(data.user).toMatchObject({ companyId: b.companyId, role: RoleName.SALES });
    expect(data.user.workspaces?.map((w) => w.companyId).sort()).toEqual([a.companyId, b.companyId].sort());
    await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', `Bearer ${data.accessToken}`).expect(200);
    const person = await prisma.user.findUniqueOrThrow({ where: { email: personEmail } });
    const inA = await prisma.companyMembership.findUniqueOrThrow({ where: { userId_companyId: { userId: person.id, companyId: a.companyId } }, include: { role: true } });
    expect(inA).toMatchObject({ status: 'ACTIVE', role: { name: RoleName.ADMIN } });
    // The same invitation cannot be used twice.
    expect((await join(await signIn(personEmail), token)).status).toBe(400);

    // Somebody who left and comes back starts without what the Owner gave them before.
    const inB = { userId_companyId: { userId: person.id, companyId: b.companyId } };
    await prisma.companyMembership.update({ where: inB, data: { status: 'REMOVED', isHr: true, seesPay: true } });
    expect((await join(await signIn(personEmail), await invitation(personEmail, RoleName.SALES))).status).toBe(201);
    expect(await prisma.companyMembership.findUniqueOrThrow({ where: inB })).toMatchObject({ status: 'ACTIVE', isHr: false, seesPay: null });
  });
});
