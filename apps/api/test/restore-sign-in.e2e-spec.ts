import { randomBytes, randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, BillingCycle, MfaMethod, OnboardingStage, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { noEmailAddress } from '../src/common/auth/no-email';
import { askRestoreQuestion, RESTORE_QUESTION_TTL_MS } from '../src/common/auth/restore-question';
import { signStepUpPass } from '../src/common/auth/step-up';
import { MailService } from '../src/common/mail/mail.service';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuthService, type LoginContext } from '../src/modules/auth/auth.service';
import { PasswordResetService } from '../src/modules/auth/password-reset.service';
import { MADE_UP_CERTIFICATE, MadeUpRestoreKey } from '../src/modules/auth/testing/made-up-restore-key.testing';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';

type Headers = Record<string, string>;
type SignedIn = { accessToken: string; refreshToken: string; user: { id: string; companyId: string | null; onboardingStage: string } };
type Place = { companyId: string; shopId: string };
const PASSWORD = 'Rs-Restore-Pass-2026!';
const DAY = 24 * 3600_000;

/**
 * The sign-in that comes back by itself on a new Android phone, over real HTTP and a real database: the key that is made for
 * a sign-in, what it opens on another phone, what that sign-in may not do, and that whatever ends a sign-in ends its keys.
 * The keys are real P-256 keys that answer like Android's.
 */
describe('Phone app: the sign-in comes back on a new phone (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let place: Place;
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const created: string[] = [];
  const userIds: string[] = [];
  const saved: Record<string, string | undefined> = {};
  const mailed: Array<{ to: string; subject: string; text: string }> = [];
  let seq = 0;
  jest.setTimeout(120_000);

  const http = () => request(app.getHttpServer());
  const data = <T>(res: request.Response) => unwrap<T>(res.body) as T;
  const code = (res: request.Response) => (res.body?.error?.code ?? res.body?.code) as string | undefined;
  const answerOf = (res: request.Response) => [res.status, code(res)];
  const device = () => `device-rs-${tag}-${++seq}`;
  const phoneHeaders = (deviceId: string, name = 'Pixel%208'): Headers => ({ 'X-Client': 'mobile-app', 'X-Device-Id': deviceId, 'X-Device-Name': name });
  const sidOf = (token: string): string => (JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()) as { sid: string }).sid;
  const sessionOf = (token: string) => prisma.session.findUniqueOrThrow({ where: { id: sidOf(token) } });
  const near = (actual: Date, expected: number) => expect(Math.abs(actual.getTime() - expected)).toBeLessThan(2 * 60_000);

  async function newPlace(): Promise<Place> {
    const name = `${tag}-${++seq}`;
    const company = await prisma.company.create({ data: { companyCode: `RS${name.toUpperCase()}`, companyName: `Restore ${name}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * DAY) } });
    created.push(company.id);
    const shop = await prisma.shop.create({ data: { companyId: company.id, shopNumber: `RS-${name}`, shopName: `Shop ${name}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `rs-shop-${name}@e2e.local` } });
    return { companyId: company.id, shopId: shop.id };
  }
  async function person(extra: { role?: RoleName; at?: Place; email?: string; mfaEnabled?: boolean; mfaMethod?: MfaMethod; mfaEnrolledAt?: Date; onboardingStage?: OnboardingStage } = {}) {
    const { role = RoleName.OWNER, at = place, email = `rs-${tag}-${++seq}@e2e.local`, ...rest } = extra;
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const made = await prisma.user.create({ data: { name: `Restore ${seq}`, email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId, shopId: at.shopId, ...rest } });
    userIds.push(made.id);
    return made;
  }

  const onPhone = (signedIn: { accessToken: string; refreshToken: string }, userId: string, deviceId: string) => {
    const auth = (extra: Headers = {}): Headers => ({ ...phoneHeaders(deviceId), Authorization: `Bearer ${signedIn.accessToken}`, ...extra });
    /** With "Confirm it's you" done. */
    const confirmed = () => auth({ 'X-Step-Up': signStepUpPass(app.get(ConfigService), userId, deviceId).token });
    return { ...signedIn, userId, deviceId, auth, confirmed };
  };
  type Phone = ReturnType<typeof onPhone>;
  async function signIn(email: string, password = PASSWORD, deviceId = device()): Promise<Phone> {
    const signedIn = data<SignedIn>(await http().post('/api/v1/auth/mobile/login').set(phoneHeaders(deviceId)).send({ email, password }).expect(201));
    return onPhone(signedIn, signedIn.user.id, deviceId);
  }
  /** A sign-in in another way than with a password. */
  async function signInAs(userId: string, ctx: LoginContext, companyId?: string): Promise<Phone> {
    const deviceId = device();
    const result = await app.get(AuthService, { strict: false }).issueSessionForUser(userId, { client: 'mobile-app', deviceId, ...ctx }, companyId);
    return onPhone({ accessToken: result.accessToken, refreshToken: result.refreshCookieValue }, userId, deviceId);
  }
  const web = async (email: string): Promise<Headers> => ({ Authorization: `Bearer ${data<{ accessToken: string }>(await http().post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(201)).accessToken}` });

  const askToMake = (phone: Phone, headers = phone.auth()) => http().post('/api/v1/auth/mobile/restore-key/options').set(headers);
  const keep = (phone: Phone, credential: unknown) => http().post('/api/v1/auth/mobile/restore-key').set(phone.auth()).send({ credential });
  const options = async (phone: Phone) => data<{ challenge: string; rp: { id: string }; user: { id: string } }>(await askToMake(phone).expect(201));
  async function makeKey(phone: Phone): Promise<MadeUpRestoreKey> {
    const key = new MadeUpRestoreKey();
    expect(data(await keep(phone, key.make(await options(phone))).expect(201))).toEqual({ kept: true });
    return key;
  }
  const question = async () => data<{ challenge: string }>(await http().post('/api/v1/auth/mobile/restore/start').set(phoneHeaders(device())).expect(201));
  const send = (credential: unknown, headers = phoneHeaders(device())) => http().post('/api/v1/auth/mobile/restore').set(headers).send({ credential });
  const open = async (key: MadeUpRestoreKey, headers?: Headers) => send(key.use(await question()), headers);
  async function restored(key: MadeUpRestoreKey, userId: string): Promise<Phone> {
    const deviceId = device();
    return onPhone(data<SignedIn>(await open(key, phoneHeaders(deviceId)).then((res) => expectStatus(res, 201))), userId, deviceId);
  }
  const expectStatus = (res: request.Response, status: number) => {
    expect({ status: res.status, body: res.body }).toMatchObject({ status });
    return res;
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [key, value] of Object.entries({ OTP_PROVIDER: 'dummy', OTP_DUMMY_CODE: '000000', MFA_REQUIRED_ROLES: '', MOBILE_APP_CERTS: MADE_UP_CERTIFICATE })) { saved[key] = process.env[key]; process.env[key] = value; }
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    // Mail is captured, not sent.
    const mail = app.get(MailService);
    jest.spyOn(mail, 'isConfigured').mockReturnValue(true);
    jest.spyOn(mail, 'sendPlatformMail').mockImplementation(async (m: { to: string; subject: string; text: string }) => { mailed.push({ to: m.to, subject: m.subject, text: m.text }); return undefined as never; });
    await prisma.role.createMany({ data: [{ name: RoleName.STAFF, permissions: [] }], skipDuplicates: true });
    place = await newPlace();
  });

  beforeEach(() => {
    process.env.MFA_REQUIRED_ROLES = '';
    process.env.MOBILE_APP_CERTS = MADE_UP_CERTIFICATE;
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (!app) return;
    const byUser = { where: { userId: { in: userIds } } };
    await prisma.stepUpDevice.deleteMany(byUser);
    await prisma.authChallenge.deleteMany(byUser);
    await prisma.trustedAppDevice.deleteMany(byUser);
    await prisma.passwordResetRequest.deleteMany(byUser).catch(() => undefined);
    await prisma.session.deleteMany(byUser);
    await prisma.auditLog.deleteMany(byUser).catch(() => undefined);
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    // One by one: each company is looked up in hundreds of tables, and there are many here.
    for (const id of created) await deleteTestCompanies(prisma, [id]);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('brings back the person, the company and the day of the sign-in; the old phone stays signed in, and one mail tells of it', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person();
    const old = await signIn(who.email);
    const key = await makeKey(old);
    const began = new Date(Date.now() - 130 * DAY);
    await prisma.session.update({ where: { id: sidOf(old.refreshToken) }, data: { createdAt: began } });
    // Another company was opened last, somewhere else.
    const elsewhere = await newPlace();
    await prisma.companyMembership.create({ data: { userId: who.id, companyId: elsewhere.companyId, roleId: who.roleId, defaultShopId: elsewhere.shopId, lastUsedAt: new Date(Date.now() + 60_000) } });

    const deviceId = device();
    const answer = data<SignedIn>(expectStatus(await open(key, phoneHeaders(deviceId, 'Pixel%209')), 201));
    expect(Object.keys(answer).sort()).toEqual(['accessToken', 'refreshToken', 'user']);
    expect(answer.user).toMatchObject({ id: who.id, companyId: place.companyId });
    const session = await sessionOf(answer.refreshToken);
    expect(session).toMatchObject({
      userId: who.id, client: 'mobile-app', deviceId, deviceName: 'Pixel 9', activeCompanyId: place.companyId,
      authMethod: 'password', createdAt: began, restoredFromId: sidOf(old.refreshToken), secondStep: null, passwordSetAt: null, revokedAt: null,
    });
    near(session.expiresAt!, began.getTime() + 180 * DAY);

    // Both phones go on, and the new one does not get older by being used.
    const renew = (refreshToken: string, from: string) => http().post('/api/v1/auth/mobile/refresh').set(phoneHeaders(from)).send({ refreshToken });
    await renew(old.refreshToken, old.deviceId).expect(201);
    const renewed = data<SignedIn>(await renew(answer.refreshToken, deviceId).expect(201));
    near((await sessionOf(renewed.refreshToken)).expiresAt!, began.getTime() + 180 * DAY);

    const { sessions } = data<{ sessions: Array<{ id: string; restored: boolean }> }>(await http().get('/api/v1/auth/sessions').set('Authorization', `Bearer ${answer.accessToken}`).expect(200));
    expect(Object.fromEntries(sessions.map((s) => [s.id, s.restored]))).toEqual({ [sidOf(old.refreshToken)]: false, [session.id]: true });
    expect(sessions.every((s) => !('restoredFromId' in s))).toBe(true);
    const logged = await prisma.auditLog.findMany({ where: { userId: who.id, action: AuditAction.LOGIN, deviceId } });
    expect(logged.map((row) => row.metadata)).toEqual([expect.objectContaining({ restored: true })]);

    // The answer was lost and the phone asks once more: the same move, and no second mail.
    const again = data<SignedIn>(expectStatus(await open(key, phoneHeaders(deviceId, 'Pixel%209')), 201));
    expect((await sessionOf(answer.refreshToken)).revokedAt).not.toBeNull();
    expect((await sessionOf(again.refreshToken)).revokedAt).toBeNull();
    const toThem = () => mailed.filter((m) => m.to === who.email);
    for (let i = 0; i < 40 && !toThem().length; i += 1) await new Promise((done) => setTimeout(done, 50));
    await new Promise((done) => setTimeout(done, 300));
    expect(toThem().map((m) => m.subject)).toEqual(['Your SoftdigitIMS sign-in was carried over to a new phone']);
    expect(toThem()[0].text).toContain('carried over to Pixel 9');
  });

  it('ends 180 days after the first sign-in, and no renewal goes past that day', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person();
    const old = await signIn(who.email);
    const key = await makeKey(old);
    await prisma.session.update({ where: { id: sidOf(old.refreshToken) }, data: { createdAt: new Date(Date.now() - 180 * DAY + 3000) } });
    const phone = await restored(key, who.id);
    const { expiresAt } = await sessionOf(phone.refreshToken);
    await new Promise((done) => setTimeout(done, Math.max(0, expiresAt!.getTime() - Date.now()) + 1100));
    await http().post('/api/v1/auth/mobile/refresh').set(phoneHeaders(phone.deviceId)).send({ refreshToken: phone.refreshToken }).expect(401);
  });

  it('asks for no code with two-step on, and leaves a lock after wrong passwords where it is', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person();
    const key = await makeKey(await signIn(who.email));
    const lockedUntil = new Date(Date.now() + 20 * 60_000);
    await prisma.user.update({ where: { id: who.id }, data: { mfaEnabled: true, mfaMethod: MfaMethod.SMS, failedLoginCount: 5, lockedUntil } });
    await restored(key, who.id);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: who.id } })).toMatchObject({ failedLoginCount: 5, lockedUntil });
  });

  it('a fingerprint key needs a code there, also minutes after the sign-in', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person();
    const phone = await restored(await makeKey(await signIn(who.email)), who.id);
    const register = (headers: Headers) => http().post('/api/v1/me/step-up/key').set(headers).send({ publicKey: randomBytes(32).toString('base64url') });
    expect(answerOf(await register(phone.auth()))).toEqual([403, 'STEP_UP_KEY_NEEDS_CODE']);
    const { ticket } = data<{ ticket: string }>(await http().post('/api/v1/me/step-up/email/start').set(phone.auth()).expect(201));
    const pass = data<{ token: string }>(await http().post('/api/v1/me/step-up/code').set(phone.auth()).send({ code: '000000', ticket }).expect(201));
    await register(phone.auth({ 'X-Step-Up': pass.token })).expect(201);
  });

  it('adds no way to sign in, also without two-step, until the person signs in once more', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person();
    const phone = await restored(await makeKey(await signIn(who.email)), who.id);
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } });
    const enroll = (headers: Headers) => http().post('/api/v1/auth/mfa/settings/enroll/start').set(headers).send({});
    expect(answerOf(await enroll(phone.auth()))).toEqual([403, 'SIGN_IN_AGAIN']);
    expect(answerOf(await http().post('/api/v1/users/invite').set(phone.confirmed()).send({ email: `rs-new-${tag}@e2e.local`, roleId, shopId: place.shopId }))).toEqual([403, 'SIGN_IN_AGAIN']);
    const config = data<{ mayChangeLogins: boolean }>(await http().get('/api/v1/me/config').set(phone.auth({ 'X-App-Version': '1.1.0' })).expect(200));
    expect(config.mayChangeLogins).toBe(false);
    // A key made there opens a third phone, which may no more than the second.
    const third = await restored(await makeKey(phone), who.id);
    expect(answerOf(await enroll(third.auth()))).toEqual([403, 'SIGN_IN_AGAIN']);
    const signedIn = await signIn(who.email, PASSWORD, phone.deviceId);
    await enroll(signedIn.auth()).expect(201);
  });

  it('the door of HR asks for a new sign-in', async () => {
    if (!E2E_DB_ENABLED) return;
    const at = await newPlace();
    await app.get(FeatureFlagsService, { strict: false }).setEnabled(at.companyId, 'hr-office', true);
    const who = await person({ at, mfaEnabled: true, mfaMethod: MfaMethod.SMS, mfaEnrolledAt: new Date(Date.now() - DAY) });
    const old = await signInAs(who.id, { secondStep: 'app' });
    const state = async (phone: Phone) => data<{ applies: boolean; state: string }>(await http().get('/api/v1/auth/hr-access').set(phone.auth()).expect(200));
    expect(await state(old)).toMatchObject({ applies: true, state: 'OPEN' });
    expect(await state(await restored(await makeKey(old), who.id))).toMatchObject({ applies: true, state: 'SIGN_IN_AGAIN' });
  });

  it('refuses every answer that is not from this app for this key, and the key goes on working', async () => {
    if (!E2E_DB_ENABLED) return;
    const [who, other] = [await person(), await person()];
    const key = await makeKey(await signIn(who.email));
    const theirs = await makeKey(await signIn(other.email));
    const handleOf = (id: string) => Buffer.from(id, 'utf8').toString('base64url');
    const q = await question();
    const right = key.use(q);
    const flipped = Buffer.from(right.response.signature, 'base64url');
    flipped[flipped.length - 1] ^= 1;
    const neverKept = new MadeUpRestoreKey();
    neverKept.make({ ...q, rp: { id: 'softdigitconsulting.com' }, user: { id: handleOf(who.id) } });
    const wrong: Record<string, unknown> = {
      'another origin': key.use(q, { origin: 'android:apk-key-hash:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }),
      'a website': key.use(q, { origin: 'https://softdigitconsulting.com' }),
      'another service': key.use(q, { service: 'example.com' }),
      'an answer for making a key': key.use(q, { type: 'webauthn.create' }),
      'the key of somebody else': key.use(q, { userHandle: handleOf(other.id) }),
      'a changed signature': { ...right, response: { ...right.response, signature: flipped.toString('base64url') } },
      'signed by another key': { ...right, response: theirs.use(q, { userHandle: handleOf(who.id) }).response },
      'a key that was never kept': neverKept.use(q),
      'nothing in it': {},
      'no handle': { ...right, response: { ...right.response, userHandle: undefined } },
    };
    for (const [what, credential] of Object.entries(wrong)) expect([what, ...answerOf(await send(credential))]).toEqual([what, 401, 'RESTORE_REFUSED']);
    await send(right).expect(201);
  });

  it('a question counts for five minutes, for its purpose, and once', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person();
    const old = await signIn(who.email);
    const key = await makeKey(old);
    const config = app.get(ConfigService);
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() - RESTORE_QUESTION_TTL_MS - 1000);
    const late = askRestoreQuestion(config, 'use');
    now.mockRestore();
    const forMaking = (await options(old)).challenge;
    const ofAnotherServer = askRestoreQuestion({ getOrThrow: () => 'another-secret-of-more-than-32-letters' } as unknown as ConfigService, 'use');
    for (const challenge of [late, forMaking, ofAnotherServer]) {
      expect(answerOf(await send(key.use({ challenge })))).toEqual([409, 'RESTORE_ASK_AGAIN']);
    }
    const answer = key.use(await question());
    await send(answer).expect(201);
    expect(answerOf(await send(answer))).toEqual([409, 'RESTORE_ASK_AGAIN']);
    // Two phones at the same moment with one answer.
    const both = key.use(await question());
    expect((await Promise.all([send(both), send(both)])).map((res) => res.status).sort()).toEqual([201, 409]);
  });

  it('keeps the two newest keys of a sign-in, and takes the same answer twice for one key', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person();
    const phone = await signIn(who.email);
    const [first, second] = [await makeKey(phone), await makeKey(phone)];
    await restored(first, who.id);
    const third = new MadeUpRestoreKey();
    const answer = third.make(await options(phone));
    for (let i = 0; i < 2; i += 1) await keep(phone, answer).expect(201);
    expect(await prisma.restoreKey.count({ where: { sessionId: sidOf(phone.refreshToken) } })).toBe(2);
    expect(answerOf(await open(first))).toEqual([401, 'RESTORE_REFUSED']);
    for (const key of [second, third]) await restored(key, who.id);
  });

  it('makes no key for who has no pages in the app, no email, a sign-in by HR’s code, or a set-up that is not finished', async () => {
    if (!E2E_DB_ENABLED) return;
    const owner = await person();
    const none = await signInAs((await person({ email: noEmailAddress() })).id, { method: 'phone' });
    const byHr = await signInAs(owner.id, { method: 'hr_code' }, place.companyId);
    for (const phone of [none, byHr]) expect(answerOf(await askToMake(phone))).toEqual([403, 'RESTORE_KEY_NOT_KEPT']);
    for (const isHr of [false, true]) {
      const { id } = await person({ role: RoleName.STAFF });
      await prisma.companyMembership.update({ where: { userId_companyId: { userId: id, companyId: place.companyId } }, data: { isHr } });
      expect((await askToMake(await signInAs(id, { method: 'phone' }))).status).toBe(403);
    }
    const atSetUp = await person();
    const unfinished = await signIn(atSetUp.email);
    await prisma.user.update({ where: { id: atSetUp.id }, data: { onboardingStage: OnboardingStage.SECURITY, securityReturnStage: OnboardingStage.DONE } });
    expect(answerOf(await askToMake(unfinished))).toEqual([403, 'ONBOARDING_INCOMPLETE']);
  });

  it('makes a key only in the phone app, on the phone of the sign-in, while it stands, and for that sign-in alone', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person();
    const [phone, second] = [await signIn(who.email), await signIn(who.email)];
    expect((await askToMake(phone, { Authorization: phone.auth().Authorization })).status).toBe(400);
    expect((await askToMake(phone, { ...phone.auth(), 'X-Client': 'hr-app' })).status).toBe(400);
    expect(answerOf(await askToMake(phone, { ...phone.auth(), 'X-Device-Id': second.deviceId }))).toEqual([403, 'RESTORE_KEY_NOT_KEPT']);

    const key = new MadeUpRestoreKey();
    const asked = await options(phone);
    // The person's id and nothing else of them.
    expect(JSON.stringify(asked)).not.toContain(who.email);
    expect(Buffer.from(asked.user.id, 'base64url').toString('utf8')).toBe(who.id);
    expect(answerOf(await keep(second, key.make(asked)))).toEqual([409, 'RESTORE_ASK_AGAIN']);
    expect(answerOf(await keep(phone, key.make(asked, { origin: 'https://softdigitconsulting.com' })))).toEqual([400, 'RESTORE_KEY_REFUSED']);
    expect(answerOf(await keep(phone, key.make(asked, { service: 'example.com' })))).toEqual([400, 'RESTORE_KEY_REFUSED']);
    await keep(phone, key.make(asked)).expect(201);
    // A key belongs to the sign-in it was made for.
    expect(answerOf(await keep(second, key.make(await options(second))))).toEqual([400, 'RESTORE_KEY_REFUSED']);

    const late = await options(second);
    await http().post('/api/v1/auth/mobile/logout').set(second.auth()).send({ refreshToken: second.refreshToken }).expect(201);
    expect((await keep(second, new MadeUpRestoreKey().make(late))).status).toBe(401);
  });

  it('on a phone that cannot lock itself, a sign-in that rested for more than 12 hours does not come back', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person();
    const old = await signIn(who.email);
    const key = await makeKey(old);
    await prisma.session.update({ where: { id: sidOf(old.refreshToken) }, data: { lastSeenAt: new Date(Date.now() - 13 * 3600_000) } });
    const unlocked = () => ({ ...phoneHeaders(device()), 'X-App-Lock': 'off' });
    expect(answerOf(await open(key, unlocked()))).toEqual([401, 'RESTORE_REFUSED']);
    expect((await sessionOf(old.refreshToken)).revokedAt).toBeNull();
    await restored(key, who.id);
    await prisma.session.update({ where: { id: sidOf(old.refreshToken) }, data: { lastSeenAt: new Date() } });
    await open(key, unlocked()).then((res) => expectStatus(res, 201));
  });

  it('does not open at a two-step set-up that it could not finish; the key waits', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person();
    const key = await makeKey(await signIn(who.email));
    process.env.MFA_REQUIRED_ROLES = 'OWNER';
    const before = await prisma.session.count({ where: { userId: who.id } });
    expect(answerOf(await open(key, { ...phoneHeaders(device()), 'X-Client-Capabilities': 'onboarding' }))).toEqual([403, 'ONBOARDING_INCOMPLETE']);
    expect(await prisma.session.count({ where: { userId: who.id } })).toBe(before);
    await prisma.user.update({ where: { id: who.id }, data: { mfaEnabled: true, mfaMethod: MfaMethod.SMS, onboardingStage: OnboardingStage.DONE, securityReturnStage: null } });
    await restored(key, who.id);
  });

  it('is off without the certificates of the app, and then not named to it', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person();
    const phone = await signIn(who.email);
    const key = await makeKey(phone);
    const answer = key.use(await question());
    const serverCan = async () => data<{ serverCan: string[] }>(await http().get('/api/v1/me/config').set(phone.auth({ 'X-App-Version': '1.1.0' })).expect(200)).serverCan;
    expect(await serverCan()).toContain('restore-sign-in');
    delete process.env.MOBILE_APP_CERTS;
    expect(await serverCan()).not.toContain('restore-sign-in');
    expect((await askToMake(phone)).status).toBe(404);
    expect((await keep(phone, {})).status).toBe(404);
    expect((await http().post('/api/v1/auth/mobile/restore/start').set(phoneHeaders(device()))).status).toBe(404);
    expect((await send(answer)).status).toBe(404);
    // With another certificate the app is another app.
    process.env.MOBILE_APP_CERTS = MADE_UP_CERTIFICATE.split(':').reverse().join(':');
    expect(answerOf(await open(key))).toEqual([401, 'RESTORE_REFUSED']);
    process.env.MOBILE_APP_CERTS = MADE_UP_CERTIFICATE;
    for (const headers of [{}, { ...phoneHeaders(device()), 'X-Client': 'hr-app' }]) expect((await open(key, headers)).status).toBe(400);
    await restored(key, who.id);
  });

  describe('whatever ends the sign-in ends its key', () => {
    type Given = { who: { id: string; email: string }; phone: Phone; at: Place };
    const auth = () => app.get(AuthService, { strict: false });
    const renew = (refreshToken: string, deviceId: string) => http().post('/api/v1/auth/mobile/refresh').set(phoneHeaders(deviceId)).send({ refreshToken });
    const ownerOf = async (at: Place) => web((await person({ at })).email);

    const ways: Record<string, (given: Given) => unknown> = {
      'signing out on the old phone': ({ phone }) => http().post('/api/v1/auth/mobile/logout').set(phone.auth()).send({ refreshToken: phone.refreshToken }).expect(201),
      'signing that phone out from another one': async ({ who, phone }) => http().delete(`/api/v1/auth/sessions/${sidOf(phone.refreshToken)}`).set((await signIn(who.email)).confirmed()).expect(200),
      '"everywhere else" on another phone': async ({ who }) => {
        const other = await signIn(who.email);
        await http().post('/api/v1/auth/mobile/sessions/sign-out-everywhere').set(other.confirmed()).send({ refreshToken: other.refreshToken }).expect(201);
      },
      'a new password': ({ phone }) => http().patch('/api/v1/auth/password').set(phone.confirmed()).send({ currentPassword: PASSWORD, newPassword: 'Rs-Another-Pass-2027!' }).expect(200),
      'a password that was reset': async ({ who }) => {
        const otp = jest.spyOn(app.get(PasswordResetService) as unknown as { generateOtp: () => string }, 'generateOtp').mockReturnValue('482913');
        await http().post('/api/v1/auth/password-reset/request').send({ email: who.email, method: 'otp' }).expect((res) => expect(res.status).toBeLessThan(300));
        otp.mockRestore();
        await http().post('/api/v1/auth/password-reset/otp/complete').send({ email: who.email, otp: '482913', newPassword: 'Rs-Another-Pass-2027!' }).expect((res) => expect(res.status).toBeLessThan(300));
      },
      'a password set by the owner': async ({ who, at }) => http().patch(`/api/v1/users/${who.id}`).set(await ownerOf(at)).send({ password: 'Rs-Another-Pass-2027!' }).expect(200),
      'the login shut out of the company': async ({ who, at }) => http().post(`/api/v1/users/${who.id}/switch-off`).set(await ownerOf(at)).expect(200),
      'the company suspended': ({ at }) => auth().revokeAllForCompany(at.companyId),
      'every sign-in ended in the Control Center': ({ who }) => auth().endEverySession(who.id),
      'the limit of devices': async ({ who, at }) => {
        await auth().updateSessionPolicy(at.companyId, { idleTimeoutHours: 0, maxSessionsPerUser: 1 });
        await signIn(who.email);
      },
      'another sign-in on the same phone': ({ who, phone }) => signIn(who.email, PASSWORD, phone.deviceId),
      'a renewal token that was used before': async ({ phone }) => {
        const second = data<SignedIn>(await renew(phone.refreshToken, phone.deviceId).expect(201));
        await renew(second.refreshToken, phone.deviceId).expect(201);
        await renew(phone.refreshToken, phone.deviceId).expect(401);
      },
      'its renewal token on another phone': ({ phone }) => renew(phone.refreshToken, device()).expect(401),
      'its own end': ({ phone }) => prisma.session.update({ where: { id: sidOf(phone.refreshToken) }, data: { expiresAt: new Date(Date.now() - 1000) } }),
    };

    for (const [way, end] of Object.entries(ways)) {
      it(way, async () => {
        if (!E2E_DB_ENABLED) return;
        const at = await newPlace();
        const who = await person({ role: RoleName.SALES, at });
        const phone = await signIn(who.email);
        const key = await makeKey(phone);
        await restored(key, who.id);
        await end({ who, phone, at });
        expect(answerOf(await open(key))).toEqual([401, 'RESTORE_REFUSED']);
      });
    }

    it('and a login that is closed altogether', async () => {
      if (!E2E_DB_ENABLED) return;
      const who = await person();
      const key = await makeKey(await signIn(who.email));
      await prisma.user.update({ where: { id: who.id }, data: { isActive: false } });
      expect((await open(key)).status).toBe(401);
    });
  });
});
