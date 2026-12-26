import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';

const PASSWORD = 'Hn-Notice-Pass-2026!';
/** Today in India, where the company is. */
const TODAY = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const TEXT = { text: '# What we keep\nYour name.', textTamil: null, bankText: 'To pay your salary.', bankTextTamil: null, contactName: 'Meena Raman', contactReach: '+91 90000 00161' };

/** The privacy notice over real HTTP, with every guard of the server. The rules: hr-notice.e2e-spec.ts. */
describe('Privacy notice for staff over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let companyId: string;
  let shopId: string;
  let owner: string;
  let accountant: string;
  let staff: string;
  let staffId: string;
  let employeeId: string;
  let noticeId: string;
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const HR_APP = { 'X-Client': 'hr-app', 'X-Device-Id': `device-hn-${tag}-staff` };
  let savedRoles: string | undefined;
  jest.setTimeout(120_000);

  const data = <T = Record<string, unknown>>(res: request.Response) => unwrap<T>(res.body) as T;
  const call = (method: 'get' | 'put' | 'post' | 'patch', path: string, body?: object, token = owner) =>
    request(app.getHttpServer())[method](`/api/v1/${path}`).set({ Authorization: `Bearer ${token}` }).send(body);
  const inApp = (method: 'get' | 'post', path: string, body?: object) => call(method, path, body, staff).set(HR_APP);
  /** Status, code and named field. */
  const refusal = async (sent: request.Test) => {
    const { status, body } = await sent;
    return [status, body.error?.code, body.error?.details?.field].filter(Boolean).join(' ');
  };

  async function account(role: RoleName): Promise<{ id: string; email: string }> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    return prisma.user.create({ data: { name: role, email: `hn-${role.toLowerCase()}-${tag}@e2e.local`, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId, shopId } });
  }
  async function signIn(role: RoleName): Promise<string> {
    const { email } = await account(role);
    const res = await request(app.getHttpServer()).post('/api/v1/auth/mobile/login').set({ 'X-Client': 'mobile-app', 'X-Device-Id': `device-hn-${tag}-${role}` }).send({ email, password: PASSWORD }).expect(201);
    return data<{ accessToken: string }>(res).accessToken;
  }

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    savedRoles = process.env.MFA_REQUIRED_ROLES;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    companyId = (await prisma.company.create({ data: { companyCode: `HN${tag}`, companyName: `Notice ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 24 * 3600_000) } })).id;
    shopId = (await prisma.shop.create({ data: { companyId, shopNumber: `HN-${tag}`, shopName: 'Main shop', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `hn-${tag}@e2e.local` } })).id;
    owner = await signIn(RoleName.OWNER);
    accountant = await signIn(RoleName.ACCOUNTANT);
    staffId = (await account(RoleName.STAFF)).id;
    // A staff login has no password: its sign-in is made directly.
    staff = (await app.get(AuthService).issueSessionForUser(staffId, { client: 'hr-app', deviceId: HR_APP['X-Device-Id'], method: 'phone' })).accessToken;
    employeeId = data<{ id: string }>(await call('post', 'employees', { name: 'Asha', employeeCode: 'E-1', shopId, userId: staffId }).expect(201)).id;
  });

  afterAll(async () => {
    if (savedRoles === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = savedRoles;
    if (!app) return;
    const ids = (await prisma.companyMembership.findMany({ where: { companyId }, select: { userId: true } })).map((m) => m.userId);
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.companyMembership.deleteMany({ where: { companyId } });
    await deleteTestCompanies(prisma, [companyId]);
    await app.close();
  });

  it('is closed until it is switched on for the company', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(data(await call('get', 'hr-notice/available').expect(200))).toEqual({ available: false, bankYesNeeded: false });
    for (const sent of [call('get', 'hr-notice'), call('get', 'hr-notice/people'), call('put', 'hr-notice/draft', TEXT), call('post', 'hr-notice/publish', { from: TODAY }), inApp('get', 'hr/me/notice')]) expect(await refusal(sent)).toBe('403 NOT_SWITCHED_ON');
    expect(data(await inApp('get', 'hr-app/start').expect(200))).toMatchObject({ notice: null });
    await app.get(FeatureFlagsService).setEnabled(companyId, 'hr-notice', true);
    expect(data(await call('get', 'hr-notice/available').expect(200))).toEqual({ available: true, bankYesNeeded: true });
    expect(data(await call('get', 'hr-notice').expect(200))).toEqual({ draft: null, current: null, coming: null, earlier: [] });
    expect((await inApp('get', 'hr/me/notice').expect(200)).body.data).toBeNull();
  });

  it('is written, published, read in the app and seen by HR', async () => {
    if (!E2E_DB_ENABLED) return;
    // Windows line ends and spaces around are tidied, a blank text in Tamil is none.
    const draft = data(await call('put', 'hr-notice/draft', { ...TEXT, text: ' # What we keep\r\nYour name. ', textTamil: '  ', version: null }).expect(200));
    expect(draft).toEqual({ ...TEXT, version: 1 });
    const notice = data<{ id: string }>(await call('post', 'hr-notice/publish', { from: TODAY, version: 1 }).expect(201));
    noticeId = notice.id;
    expect(notice).toEqual({ ...TEXT, id: noticeId, version: 1, bankVersion: 1, from: TODAY, publishedBy: 'OWNER', publishedAt: expect.any(String) });

    expect(data(await inApp('get', 'hr-app/start').expect(200))).toMatchObject({ notice: { id: noticeId, version: 1, mustAnswer: true, agreed: null } });
    const answer = { key: randomUUID(), noticeId, language: 'EN', answer: 'READ', bank: 'YES' };
    const res = await inApp('post', 'hr/me/notice/answers', answer).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(data(res)).toMatchObject({ company: `Notice ${tag}`, answer: { value: 'READ', at: TODAY }, bank: { value: 'YES', at: TODAY } });
    expect(data(await inApp('get', 'hr/me/notice').expect(200))).toEqual(data(res));

    const line = { employeeId, name: 'Asha', shop: 'Main shop', answer: 'READ', version: 1, at: TODAY, how: 'APP', bank: 'YES', hasAccount: false };
    expect((await call('get', 'hr-notice/people?state=READ&take=1').expect(200)).body).toMatchObject({ data: [line], meta: { nextCursor: null, limit: 1, hasMore: false } });
    expect(data(await call('get', `hr-notice/people/${employeeId}`).expect(200))).toEqual(line);
    expect(data(await call('post', 'hr-notice/paper', { employeeId, noticeId, notice: false, bank: 'NO', signedOn: TODAY }).expect(200))).toEqual({ ...line, bank: 'NO' });
    const lines = data<{ action: string }[]>(await call('get', `hr-history?kind=employee&employeeId=${employeeId}`).expect(200));
    expect(lines[0].action).toBe('BANK_YES_ENDED');
  });

  it('names what is wrong', async () => {
    if (!E2E_DB_ENABLED) return;
    const without = (field: string) => Object.fromEntries(Object.entries(TEXT).filter(([key]) => key !== field));
    expect(await refusal(call('put', 'hr-notice/draft', without('text')))).toBe('400 BAD_REQUEST text');
    expect(await refusal(call('put', 'hr-notice/draft', { ...TEXT, text: 'x'.repeat(20_001) }))).toBe('400 BAD_REQUEST text');
    expect(await refusal(call('put', 'hr-notice/draft', { ...TEXT, contactName: 'x'.repeat(151) }))).toBe('400 BAD_REQUEST contactName');
    await call('put', 'hr-notice/draft', { ...TEXT, text: 'அ'.repeat(20_000) }).expect(200);
    await call('put', 'hr-notice/draft', { ...TEXT, bankText: '' }).expect(200);
    expect(await refusal(call('post', 'hr-notice/publish', { from: TODAY }))).toBe('400 NOTICE_NOT_FINISHED bankText');
    expect(await refusal(call('post', 'hr-notice/publish', { from: '2027-02-30' }))).toBe('400 BAD_REQUEST from');
    expect(await refusal(call('get', 'hr-notice/people?state=MAYBE'))).toMatch(/^400/);
    expect(await refusal(call('post', 'hr-notice/paper', { employeeId, noticeId, notice: true, bank: 'MAYBE', signedOn: TODAY }))).toBe('400 BAD_REQUEST bank');
    expect(await refusal(call('post', `hr-notice/${noticeId}/take-back`))).toBe('409 NOTICE_STARTED');
    for (const [more, field] of [[{ key: 'x' }, 'key'], [{ language: 'HI' }, 'language'], [{ answer: 'MAYBE' }, 'answer'], [{ bank: true }, 'bank']] as const) {
      expect(await refusal(inApp('post', 'hr/me/notice/answers', Object.assign({ key: randomUUID(), noticeId, language: 'EN', answer: 'READ' }, more)))).toBe(`400 BAD_REQUEST ${field}`);
    }
  });

  it('a bank account is refused by its code until there is a yes', async () => {
    if (!E2E_DB_ENABLED) return;
    // The last answer was a no.
    expect(await refusal(call('patch', `employees/${employeeId}`, { upiId: 'asha@upi' }))).toBe('409 BANK_YES_MISSING');
    await inApp('post', 'hr/me/notice/answers', { key: randomUUID(), noticeId, language: 'EN', bank: 'YES' }).expect(200);
    await call('patch', `employees/${employeeId}`, { upiId: 'asha@upi' }).expect(200);
  });

  it('is closed to staff logins and to people who may not change staff', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const path of ['hr-notice/available', 'hr-notice', 'hr-notice/people', `hr-notice/people/${employeeId}`]) {
      await call('get', path, undefined, staff).expect(403);
      await request(app.getHttpServer()).get(`/api/v1/${path}`).expect(401);
      if (path !== 'hr-notice/available') await call('get', path, undefined, accountant).expect(403);
    }
    await call('put', 'hr-notice/draft', TEXT, accountant).expect(403);
    await call('post', 'hr-notice/publish', { from: TODAY }, accountant).expect(403);
    await call('post', 'hr-notice/paper', { employeeId, noticeId, notice: true, bank: null, signedOn: TODAY }, accountant).expect(403);
  });
});
