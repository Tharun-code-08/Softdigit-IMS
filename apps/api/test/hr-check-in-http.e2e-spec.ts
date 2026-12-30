import { randomUUID } from 'crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { type INestApplication, RequestMethod } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HEADERS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import sharp from 'sharp';
import request = require('supertest');
import { ALLOW_STAFF_KEY } from '../src/common/decorators/allow-staff.decorator';
import { sealFile } from '../src/common/private-files/private-file';
import { StorageService } from '../src/common/storage/storage.service';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { SubscriptionService } from '../src/modules/billing/subscription.service';
import { FaceGateway } from '../src/modules/hr-face/face-gateway';
import { FaceMemory } from '../src/modules/hr-face/face-memory.service';
import { payslipKeyName } from '../src/modules/payroll/payslips/payslip-file-rotation';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';

const PASSWORD = 'Hr-Check-In-Pass-2026!';
const DAY_MS = 24 * 3600_000;
/** Days from today in India, where the company is. */
const day = (n: number) => new Date(Date.now() + 5.5 * 3600_000 + n * DAY_MS).toISOString().slice(0, 10);
const LOCATION = { latitude: 13.0827, longitude: 80.2707, accuracy: 8, ageSeconds: 1.5, mock: false };

/** Check-in over real HTTP with a staff login of the HR app and every guard of the server. The rules: hr-check-in.e2e-spec.ts. */
describe('Check-in of the HR app over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let companyId: string;
  let shopId: string;
  let employeeId: string;
  let owner: string;
  let accountant: string;
  let staffId: string;
  let staff: string;
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const device = `device-hci-${tag}-staff`;
  const HR_APP = { 'X-Client': 'hr-app', 'X-Device-Id': device, 'X-App-Version': '1.0.0' };
  const saved: Record<string, string | undefined> = {};
  /** Where the server under test keeps files. */
  let uploads: string;
  let jpeg: Buffer;
  jest.setTimeout(120_000);

  const data = <T = Record<string, unknown>>(res: request.Response) => unwrap<T>(res.body) as T;
  const call = (method: 'get' | 'post' | 'put' | 'delete' | 'patch', path: string, body?: object, token = owner) =>
    request(app.getHttpServer())[method](`/api/v1/${path}`).set({ Authorization: `Bearer ${token}` }).send(body);
  const punch = (more: object = {}) => ({ key: randomUUID(), kind: 'IN', secondsAgo: 2.5, timeSure: true, phoneTime: '2026-12-24T08:58:03.120+05:30', location: LOCATION, noLocation: null, photo: true, ...more });
  const sendPhoto = (id: string, token = staff, headers: Record<string, string> = HR_APP) =>
    request(app.getHttpServer()).post(`/api/v1/hr/me/punches/${id}/photo`).set({ Authorization: `Bearer ${token}`, ...headers }).attach('photo', jpeg, { filename: 'photo.jpg', contentType: 'image/jpeg' });
  const send = (body: object, token = staff, headers: Record<string, string> = HR_APP) => call('post', 'hr/me/punches', body, token).set(headers);
  const refusal = async (sent: request.Test) => {
    const { status, body } = await sent;
    return `${status} ${body.error?.code}`;
  };

  async function account(role: RoleName, name: string = role): Promise<string> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    return (await prisma.user.create({ data: { name, email: `hci-${name.toLowerCase()}-${tag}@e2e.local`, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId, shopId } })).id;
  }
  async function signIn(role: RoleName): Promise<string> {
    await account(role);
    const res = await request(app.getHttpServer()).post('/api/v1/auth/mobile/login').set({ 'X-Client': 'mobile-app', 'X-Device-Id': `device-hci-${tag}-${role}` }).send({ email: `hci-${role.toLowerCase()}-${tag}@e2e.local`, password: PASSWORD }).expect(201);
    return data<{ accessToken: string }>(res).accessToken;
  }

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const key of ['MFA_REQUIRED_ROLES', 'SECRET_VAULT_KEYS', 'SECRET_VAULT_ACTIVE_KEY']) saved[key] = process.env[key];
    Object.assign(process.env, { MFA_REQUIRED_ROLES: '', SECRET_VAULT_KEYS: `hci:${Buffer.alloc(32, 7).toString('base64')}`, SECRET_VAULT_ACTIVE_KEY: 'hci' });
    jpeg = await sharp({ create: { width: 60, height: 40, channels: 3, background: '#804020' } }).jpeg().toBuffer();
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    uploads = app.get(ConfigService).get<string>('UPLOAD_STORAGE_DIR', './storage/uploads');
    companyId = (await prisma.company.create({ data: { companyCode: `CI${tag}`, companyName: `Check-in ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * DAY_MS) } })).id;
    shopId = (await prisma.shop.create({ data: { companyId, shopNumber: `CI-${tag}`, shopName: 'Main shop', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `ci-${tag}@e2e.local` } })).id;
    owner = await signIn(RoleName.OWNER);
    accountant = await signIn(RoleName.ACCOUNTANT);
    staffId = await account(RoleName.STAFF);
    // A staff login has no password: its sign-in is made directly.
    staff = (await app.get(AuthService).issueSessionForUser(staffId, { client: 'hr-app', deviceId: device, method: 'phone' })).accessToken;
    employeeId = data<{ id: string }>(await call('post', 'employees', { name: 'Asha', employeeCode: 'E-1', shopId }).expect(201)).id;
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (!app) return;
    rmSync(join(uploads, `tenant-${companyId}`), { recursive: true, force: true });
    const ids = (await prisma.companyMembership.findMany({ where: { companyId }, select: { userId: true } })).map((m) => m.userId);
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.companyMembership.deleteMany({ where: { companyId } });
    await deleteTestCompanies(prisma, [companyId]);
    await app.close();
  });

  it('says each step that is still missing by its code, and takes the same check-in once HR has done them', async () => {
    if (!E2E_DB_ENABLED) return;
    const body = punch();
    expect(await refusal(send(body))).toBe('403 NOT_AN_EMPLOYEE');
    await call('patch', `employees/${employeeId}`, { userId: staffId }).expect(200);
    expect(await refusal(send(body))).toBe('403 ATTENDANCE_OFF');
    expect(await refusal(send(punch({ secondsAgo: 36 * 86_400 })))).toBe('409 TOO_OLD');
    expect(await refusal(call('get', `check-in-rules/${employeeId}`))).toBe('403 FORBIDDEN');
    await app.get(FeatureFlagsService).setEnabled(companyId, 'hr-attendance', true);
    expect(await refusal(send(body))).toBe('409 ATTENDANCE_NOT_STARTED');
    await call('put', `hr-shops/${shopId}`, { latitude: 13.0827, longitude: 80.2707, radius: 100, outside: 'REFUSE', noLocation: 'REFUSE', attendanceFrom: day(-3) }).expect(200);
    await call('patch', `employees/${employeeId}`, { joiningDate: day(3) }).expect(200);
    expect(await refusal(send(body))).toBe('409 NOT_WORKING_THEN');
    await call('patch', `employees/${employeeId}`, { joiningDate: day(-3) }).expect(200);

    const res = await send(body).expect(201);
    expect(res.body.success).toBe(true);
    const answer = data<{ punch: { id: string; time: string; receivedAt: string }; day: object }>(res);
    expect(answer.punch).toEqual({ id: expect.any(String), kind: 'IN', time: expect.any(String), receivedAt: expect.any(String), state: 'COUNTED', marks: [], shop: { id: shopId, name: 'Main shop' }, place: 'AT_SHOP', distance: null, photo: 'WAITING', reason: null });
    expect(Date.parse(answer.punch.receivedAt) - Date.parse(answer.punch.time)).toBe(2500);
    // No shift was given yet.
    expect(answer.day).toMatchObject({ state: 'WORKING', kind: 'NO_SHIFT', shift: null, way: 'PHONE', checkIn: answer.punch.time, punches: [answer.punch] });
    // Again, as after an answer that was lost.
    expect(data<{ punch: object }>(await send({ ...body, secondsAgo: 30 }).expect(201)).punch).toEqual(answer.punch);
    expect(await refusal(send({ ...body, kind: 'OUT' }))).toBe('409 KEY_USED');
  });

  it('refuses at the shop door with the distance, and everything that cannot be read with one code', async () => {
    if (!E2E_DB_ENABLED) return;
    const away = data<{ punch: object }>(await send(punch({ kind: 'OUT', location: { ...LOCATION, latitude: 13.0854 } })).expect(201));
    expect(away.punch).toMatchObject({ state: 'REFUSED', marks: ['OUTSIDE'], place: 'OUTSIDE', distance: 300 });
    for (const bad of [{}, [], [punch()], punch({ kind: 'x' }), punch({ location: [] }), punch({ secondsAgo: -1 }), { ...punch(), noLocation: undefined }]) expect(await refusal(send(bad))).toBe('400 BAD_CHECK_IN');
    for (const text of ['null', '"x"', '{"key":']) expect(await refusal(send({}).set('Content-Type', 'application/json').send(text))).toBe('400 BAD_CHECK_IN');
  });

  it('is taken only from the HR app on the phone of the sign-in', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await refusal(send(punch(), staff, {}))).toBe('400 BAD_REQUEST');
    expect(await refusal(send(punch(), staff, { ...HR_APP, 'X-Device-Id': `device-hci-${tag}-other` }))).toBe('400 BAD_REQUEST');
    expect(await refusal(send(punch(), owner))).toBe('400 BAD_REQUEST');
    await request(app.getHttpServer()).post('/api/v1/hr/me/punches').set(HR_APP).send(punch()).expect(401);
  });

  it('takes the photo, and nobody can fetch it', async () => {
    if (!E2E_DB_ENABLED) return;
    const { punch: { id } } = data<{ punch: { id: string } }>(await send(punch()).expect(201));
    const res = await sendPhoto(id).expect(200);
    expect(res.body).toMatchObject({ success: true, data: { photo: 'HERE' } });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(data(await sendPhoto(id).expect(200))).toEqual({ photo: 'HERE' });
    expect(await refusal(sendPhoto(randomUUID()))).toBe('404 PUNCH_NOT_FOUND');
    expect(await refusal(sendPhoto('12'))).toBe('404 PUNCH_NOT_FOUND');
    const bad = (photo: Buffer) => request(app.getHttpServer()).post(`/api/v1/hr/me/punches/${id}/photo`).set({ Authorization: `Bearer ${staff}`, ...HR_APP }).attach('photo', photo, 'photo.jpg');
    expect(await refusal(bad(Buffer.alloc(8 * 1_048_576 + 1)))).toBe('400 BAD_PHOTO');

    const { storageKey } = await prisma.hrPunchPhoto.findFirstOrThrow({ where: { punchId: id } });
    expect(readFileSync(join(uploads, storageKey)).toString('latin1')).not.toContain('JFIF');
    for (const path of [`uploads/${storageKey}`, `api/v1/uploads/${storageKey}`, `api/v1/hr/me/punches/${id}/photo`]) await request(app.getHttpServer()).get(`/${path}`).set({ Authorization: `Bearer ${owner}` }).expect(404);
  });

  it('shows the own days', async () => {
    if (!E2E_DB_ENABLED) return;
    const res = await call('get', 'hr/me/attendance', undefined, staff).set(HR_APP).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(data(res)).toMatchObject({ serverTime: expect.any(String), way: 'PHONE', canCheckInOutside: false, shops: [{ id: shopId, name: 'Main shop', latitude: 13.0827, longitude: 80.2707, radius: 100 }] });
    const days = data<{ date: string }[]>(await call('get', `hr/me/days?from=${day(-10)}&to=${day(20)}`, undefined, staff).set(HR_APP).expect(200));
    expect([days[0].date, days.at(-1)!.date]).toEqual([day(-3), day(7)]);
    expect(await refusal(call('get', `hr/me/days?from=${day(-61)}&to=${day(1)}`, undefined, staff).set(HR_APP))).toBe('400 BAD_REQUEST');
    expect(data(await call('get', 'hr-app/start', undefined, staff).set(HR_APP).expect(200))).toMatchObject({ parts: { attendance: true } });
  });

  /** A payslip that was given out to the person, with its file. The id of the payslip. */
  async function payslipOf(): Promise<string> {
    const [id, payslipId, storageKey] = [randomUUID(), randomUUID(), `tenant-${companyId}/payslips/${randomUUID()}`];
    const { file, key } = sealFile({ companyId, name: payslipKeyName(id) }, Buffer.from('%PDF-1.4'));
    await prisma.payslipVersion.create({ data: { id, companyId, employeeId, runId: randomUUID(), payslipId, month: new Date('2026-11-01'), version: 1, ownerOnly: false, printed: { type: 'MONTHLY' }, releasedById: randomUUID(), releasedAt: new Date() } });
    await prisma.payslipFile.create({ data: { id, companyId, createdAt: new Date(), storageKey, ...key } });
    await app.get(StorageService, { strict: false }).writeBuffer(storageKey, file, { companyId, contentType: 'application/octet-stream' });
    return payslipId;
  }

  /**
   * Every address under /hr/me is a person's own, and one under /hr/team is about requests that wait for them. A new one has to be written here with a call that is right, or this fails:
   * then the same questions are asked about it as about the others.
   */
  it('every address under /hr/me and /hr/team is open to staff logins, only in the HR app on their phone, and only for what is their own', async () => {
    if (!E2E_DB_ENABLED) return;
    const { punch: { id: mine } } = data<{ punch: { id: string } }>(await send(punch()).expect(201));
    await app.get(FeatureFlagsService).setEnabled(companyId, 'hr-notice', true);
    expect(await refusal(call('get', 'hr/me/notices', undefined, staff).set(HR_APP))).toBe('403 MESSAGES_OFF');
    await app.get(FeatureFlagsService).setEnabled(companyId, 'hr-messages', true);
    await call('put', 'hr-notice/draft', { text: 'What we keep', textTamil: null, bankText: 'To pay you', bankTextTamil: null, contactName: 'Meena', contactReach: '+91 90000 00161' }).expect(200);
    const { id: noticeId } = data<{ id: string }>(await call('post', 'hr-notice/publish', { from: day(0) }).expect(201));
    // Their own request to correct a day; asked for once, taken back again and again.
    const asked = { key: randomUUID(), date: day(-1), checkIn: '09:00', checkOut: '18:00', reason: 'The phone was empty' };
    const { id: request0 } = data<{ id: string }>(await call('post', 'hr/me/corrections', asked, staff).set(HR_APP).expect(201));
    // The face check, with somebody in the place of Amazon.
    await app.get(FeatureFlagsService).setEnabled(companyId, 'hr-face', true);
    await prisma.hrCompanyRule.create({ data: { companyId, key: 'FACE_CHECK', value: 'MARK', validFrom: new Date('2020-01-01'), reason: 'x', setById: staffId } });
    await prisma.hrFaceStep.create({ data: { companyId, employeeId, kind: 'AGREED', notice: '1', at: new Date(), byId: staffId } });
    const faceSession = randomUUID();
    await app.get(FaceMemory).keepSession(faceSession, { companyId, employeeId }, { voidedBy: null });
    Object.assign(app.get(FaceGateway), {
      start: async () => ({ sessionId: randomUUID(), region: 'ap-south-1', credentials: { accessKeyId: 'a', secretAccessKey: 'b', sessionToken: 'c', expiresAt: new Date().toISOString() } }),
      result: async () => ({ state: 'NOT_FINISHED' }),
    });
    // Leave they ask for.
    for (const part of ['hr-people', 'hr-leave'] as const) await app.get(FeatureFlagsService).setEnabled(companyId, part, true);
    const { id: ownerId } = await prisma.user.findFirstOrThrow({ where: { memberships: { some: { companyId, role: { name: RoleName.OWNER } } } }, select: { id: true } });
    await prisma.hrCompanyRule.create({ data: { companyId, key: 'LEAVE_FROM', value: `${day(0).slice(0, 7)}-01`, validFrom: new Date('2020-01-01'), reason: 'x', setById: ownerId } });
    const typeId = data<{ id: string; kind: string }[]>(await call('get', 'hr-leave/types').expect(200)).find(({ kind }) => kind === 'CASUAL')!.id;
    const [wanted, sent] = [{ typeId, from: day(5), to: day(5), part: 'WHOLE' }, { typeId, from: day(8), to: day(8), part: 'WHOLE', key: randomUUID(), reason: 'My sister marries', phoneTime: new Date().toISOString() }];
    const { id: leaveId } = data<{ id: string }>(await call('post', 'hr/me/leave', sent, staff).set(HR_APP).expect(201));
    expect(data(await call('get', 'hr-app/start', undefined, staff).set(HR_APP).expect(200))).toMatchObject({ parts: { attendance: true, leave: true, permission: false }, approvals: null });
    // Time off inside a shift.
    await app.get(FeatureFlagsService).setEnabled(companyId, 'hr-permission', true);
    const { id: shiftId } = await prisma.shift.create({ data: { companyId, name: 'Day', versions: { create: { companyId, starts: 600, ends: 1140, restFrom: 840, restTo: 900, graceMinutes: 10 } } } as never });
    const withShift = (id: string) => prisma.hrUsualShift.create({ data: { companyId, employeeId: id, shiftId, weeklyOffs: [], validFrom: new Date(day(1)) } });
    await withShift(employeeId);
    const away = { date: day(2), from: '16:00', to: '17:00' };
    const sentAway = { ...away, key: randomUUID(), reason: 'To the bank', phoneTime: new Date().toISOString() };
    const { id: permissionId } = data<{ id: string }>(await call('post', 'hr/me/permission', sentAway, staff).set(HR_APP).expect(201));
    expect(await refusal(call('get', 'hr/me/payslips', undefined, staff).set(HR_APP))).toBe('403 PAYROLL_OFF');
    // The new payroll needs an HR role, and with that nobody changes staff from a phone, as the Owner here does.
    const switchPayroll = async (isOn: boolean) => { for (const feature of ['hr-office', 'hr-payroll'] as const) await app.get(FeatureFlagsService).setEnabled(companyId, feature, isOn); };
    await switchPayroll(true);
    const payslip = await payslipOf();
    type By = { token: string; headers: Record<string, string> };
    /** Whoever leads nobody has nothing here, and hears of no request. */
    const ofTeam: Record<string, (by: By) => request.Test> = {
      'GET hr/team/calendar': (by) => call('get', `hr/team/calendar?from=${day(0)}&to=${day(9)}`, undefined, by.token).set(by.headers),
      'GET hr/team/requests': (by) => call('get', 'hr/team/requests', undefined, by.token).set(by.headers),
      'GET hr/team/requests/:id': (by) => call('get', `hr/team/requests/${leaveId}`, undefined, by.token).set(by.headers),
      'GET hr/team/today': (by) => call('get', 'hr/team/today', undefined, by.token).set(by.headers),
      'GET hr/team/on-time': (by) => call('get', 'hr/team/on-time?range=WEEK', undefined, by.token).set(by.headers),
      'GET hr/team/people/:id': (by) => call('get', `hr/team/people/${employeeId}`, undefined, by.token).set(by.headers),
      'POST hr/team/requests/:id/decide': (by) => call('post', `hr/team/requests/${leaveId}/decide`, { decision: 'REJECTED', comment: 'x' }, by.token).set(by.headers),
    };
    const calls: Record<string, (by: By) => request.Test> = {
      'GET hr/me/attendance': (by) => call('get', 'hr/me/attendance', undefined, by.token).set(by.headers),
      'GET hr/me/corrections': (by) => call('get', 'hr/me/corrections', undefined, by.token).set(by.headers),
      'GET hr/me/days': (by) => call('get', `hr/me/days?from=${day(-3)}&to=${day(1)}`, undefined, by.token).set(by.headers),
      'POST hr/me/face/consent': (by) => call('post', 'hr/me/face/consent', { agreed: true, notice: '1' }, by.token).set(by.headers),
      'POST hr/me/face/session': (by) => call('post', 'hr/me/face/session', undefined, by.token).set(by.headers),
      'POST hr/me/face/session/:sessionId/result': (by) => call('post', `hr/me/face/session/${faceSession}/result`, undefined, by.token).set(by.headers),
      'POST hr/me/face/compare': (by) => request(app.getHttpServer()).post('/api/v1/hr/me/face/compare').set({ Authorization: `Bearer ${by.token}`, ...by.headers }).attach('photo', jpeg, { filename: 'photo.jpg', contentType: 'image/jpeg' }),
      'GET hr/me/leave': (by) => call('get', 'hr/me/leave', undefined, by.token).set(by.headers),
      'GET hr/me/leave/:id': (by) => call('get', `hr/me/leave/${leaveId}`, undefined, by.token).set(by.headers),
      'GET hr/me/notice': (by) => call('get', 'hr/me/notice', undefined, by.token).set(by.headers),
      'GET hr/me/notices': (by) => call('get', 'hr/me/notices', undefined, by.token).set(by.headers),
      'GET hr/me/notification-choices': (by) => call('get', 'hr/me/notification-choices', undefined, by.token).set(by.headers),
      'POST hr/me/notification-choices/:topic': (by) => call('post', 'hr/me/notification-choices/GENERAL', { on: false }, by.token).set(by.headers),
      'GET hr/me/payslips': (by) => call('get', 'hr/me/payslips', undefined, by.token).set(by.headers),
      'GET hr/me/payslips/:id/pdf': (by) => call('get', `hr/me/payslips/${payslip}/pdf`, undefined, by.token).set(by.headers),
      'GET hr/me/permission': (by) => call('get', 'hr/me/permission', undefined, by.token).set(by.headers),
      'GET hr/me/permission/:id': (by) => call('get', `hr/me/permission/${permissionId}`, undefined, by.token).set(by.headers),
      'POST hr/me/permission': (by) => call('post', 'hr/me/permission', sentAway, by.token).set(by.headers),
      'POST hr/me/permission/:id/cancel': (by) => call('post', `hr/me/permission/${permissionId}/cancel`, undefined, by.token).set(by.headers),
      'POST hr/me/permission/preview': (by) => call('post', 'hr/me/permission/preview', { ...away, date: day(3) }, by.token).set(by.headers),
      'GET hr/me/profile': (by) => call('get', 'hr/me/profile', undefined, by.token).set(by.headers),
      'POST hr/me/corrections': (by) => call('post', 'hr/me/corrections', asked, by.token).set(by.headers),
      'POST hr/me/corrections/:id/cancel': (by) => call('post', `hr/me/corrections/${request0}/cancel`, undefined, by.token).set(by.headers),
      'POST hr/me/leave': (by) => call('post', 'hr/me/leave', sent, by.token).set(by.headers),
      'POST hr/me/leave/:id/cancel': (by) => call('post', `hr/me/leave/${leaveId}/cancel`, undefined, by.token).set(by.headers),
      'POST hr/me/leave/preview': (by) => call('post', 'hr/me/leave/preview', wanted, by.token).set(by.headers),
      'POST hr/me/notice/answers': (by) => call('post', 'hr/me/notice/answers', { key: randomUUID(), noticeId, language: 'EN', answer: 'READ' }, by.token).set(by.headers),
      'POST hr/me/notices/:id/opened': (by) => call('post', `hr/me/notices/${mine}/opened`, undefined, by.token).set(by.headers),
      'PUT hr/me/push-token': (by) => call('put', 'hr/me/push-token', { token: `token-of-${by.headers['X-Device-Id']}` }, by.token).set(by.headers),
      'DELETE hr/me/push-token': (by) => call('delete', 'hr/me/push-token', undefined, by.token).set(by.headers),
      'POST hr/me/punches': (by) => send(punch(), by.token, by.headers),
      'POST hr/me/punches/:id/photo': (by) => sendPhoto(mine, by.token, by.headers),
    };
    /** What somebody else hears who names a record of this person. The others name none. */
    const NOT_THEIRS: Record<string, string> = { 'POST hr/me/face/session/:sessionId/result': '404 FACE_SESSION_NOT_FOUND', 'POST hr/me/punches/:id/photo': '404 PUNCH_NOT_FOUND', 'POST hr/me/corrections/:id/cancel': '404 REQUEST_NOT_FOUND', 'GET hr/me/leave/:id': '404 REQUEST_NOT_FOUND', 'GET hr/me/permission/:id': '404 REQUEST_NOT_FOUND', 'POST hr/me/permission/:id/cancel': '404 REQUEST_NOT_FOUND', 'POST hr/me/leave/:id/cancel': '404 REQUEST_NOT_FOUND', 'GET hr/me/payslips/:id/pdf': '404 PAYSLIP_NOT_FOUND' };
    const MAKES_ONE = ['POST hr/me/punches', 'POST hr/me/corrections', 'POST hr/me/leave', 'POST hr/me/permission'];

    const routes = [...app.get(ModulesContainer).values()].flatMap((module) => [...module.controllers.values()]).flatMap(({ metatype }) => {
      const type = metatype as { prototype: Record<string, object> } & object;
      return Object.getOwnPropertyNames(type.prototype).flatMap((name) => {
        const handler = type.prototype[name];
        const method = typeof handler === 'function' ? (Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined) : undefined;
        if (method === undefined) return [];
        const paths = [Reflect.getMetadata(PATH_METADATA, type), Reflect.getMetadata(PATH_METADATA, handler)].map((path: string | string[]) => [path].flat());
        return paths[0].flatMap((base) => paths[1].map((path) => ({ route: `${RequestMethod[method]} ${[base, path].join('/').split('/').filter(Boolean).join('/')}`, handler })));
      });
    }).filter(({ route }) => /^\S+ hr\/(me|team)(\/|$)/.test(route));
    expect(routes.map(({ route }) => route).sort()).toEqual(Object.keys({ ...calls, ...ofTeam }).sort());
    for (const { route, handler } of routes) {
      expect([route, Reflect.getMetadata(ALLOW_STAFF_KEY, handler)]).toEqual([route, true]);
      expect([route, Reflect.getMetadata(HEADERS_METADATA, handler)]).toEqual([route, [{ name: 'Cache-Control', value: 'no-store' }]]);
    }

    const colleagueId = await account(RoleName.STAFF, 'Colleague');
    const theirDevice = `device-hci-${tag}-colleague`;
    const colleague = { token: (await app.get(AuthService).issueSessionForUser(colleagueId, { client: 'hr-app', deviceId: theirDevice, method: 'phone' })).accessToken, headers: { ...HR_APP, 'X-Device-Id': theirDevice } };
    const askThese = async (these: typeof calls, by: By) => Object.fromEntries(await Promise.all(Object.entries(these).map(async ([route, send]) => [route, await refusal(send(by))])));
    const ask = (by: By) => askThese(calls, by);
    const all = (answer: string, these = calls) => Object.fromEntries(Object.keys(these).map((route) => [route, answer]));
    expect(await askThese(ofTeam, { token: 'x', headers: HR_APP })).toEqual(all('401 UNAUTHORIZED', ofTeam));
    for (const by of [{ token: staff, headers: {} }, { token: staff, headers: colleague.headers }, { token: owner, headers: HR_APP }]) expect(await askThese(ofTeam, by)).toEqual(all('400 BAD_REQUEST', ofTeam));

    expect(await ask({ token: 'x', headers: HR_APP })).toEqual(all('401 UNAUTHORIZED'));
    expect(await ask({ token: staff, headers: {} })).toEqual(all('400 BAD_REQUEST'));
    expect(await ask({ token: staff, headers: { ...HR_APP, 'X-Client': 'mobile-app' } })).toEqual(all('400 BAD_REQUEST'));
    expect(await ask({ token: staff, headers: colleague.headers })).toEqual(all('400 BAD_REQUEST'));
    expect(await ask({ token: owner, headers: HR_APP })).toEqual(all('400 BAD_REQUEST'));
    // A login of the company that is not linked to an employee.
    expect(await ask(colleague)).toEqual(all('403 NOT_AN_EMPLOYEE'));
    // Now a colleague in the same shop: their own answer, with nothing of the first person.
    await switchPayroll(false);
    const { id: theirEmployee } = data<{ id: string }>(await call('post', 'employees', { name: 'Bala', employeeCode: 'E-2', shopId, userId: colleagueId, joiningDate: day(-3) }).expect(201));
    await withShift(theirEmployee);
    for (const by of [colleague, { token: staff, headers: HR_APP }]) {
      expect(await askThese(ofTeam, by)).toEqual({ 'GET hr/team/calendar': '200 undefined', 'GET hr/team/requests': '200 undefined', 'GET hr/team/requests/:id': '404 REQUEST_NOT_FOUND', 'GET hr/team/today': '200 undefined', 'GET hr/team/on-time': '200 undefined', 'GET hr/team/people/:id': '404 PERSON_NOT_FOUND', 'POST hr/team/requests/:id/decide': '404 REQUEST_NOT_FOUND' });
      expect(data<object[]>(await ofTeam['GET hr/team/calendar'](by))).toEqual([]);
      expect(data(await ofTeam['GET hr/team/today'](by))).toMatchObject({ size: 0, people: [] });
      // Somebody who exists and somebody who does not are the same answer.
      const [theirs, nobody] = await Promise.all([employeeId, randomUUID()].map((id) => call('get', `hr/team/people/${id}`, undefined, by.token).set(by.headers)));
      expect({ ...theirs.body.error, requestId: null }).toEqual({ ...nobody.body.error, requestId: null });
    }
    // Once the first person reports to the colleague, who sees nothing of the type or the reason.
    await prisma.employee.update({ where: { id: employeeId }, data: { reportsToId: theirEmployee } });
    const one = (query = '') => call('get', `hr/team/people/${employeeId}${query}`, undefined, colleague.token).set(colleague.headers);
    const told = await one().expect(200);
    expect(data(told)).toMatchObject({ person: { employeeId }, today: { employeeId }, month: day(0).slice(0, 7), leave: { requests: [{ id: leaveId, from: day(8), days: 1, status: 'WAITING' }] }, permission: { used: 0, limit: 2, requests: [{ id: permissionId, date: day(2), minutes: 60, status: 'WAITING' }] } });
    for (const secret of ['Casual', 'My sister marries', 'To the bank', 'The phone was empty', typeId]) expect(told.text).not.toContain(secret);
    expect([await refusal(one('?month=2999-01')), await refusal(one('?month=x')), await refusal(one('?year=1'))]).toEqual(['400 BAD_REQUEST', '400 BAD_REQUEST', '400 BAD_REQUEST']);
    expect(await refusal(call('get', 'hr/team/people/12', undefined, colleague.token).set(colleague.headers))).toBe('400 BAD_REQUEST');
    // Not after the last working day of the one who leads.
    const membership = { userId_companyId: { userId: colleagueId, companyId } };
    await prisma.companyMembership.update({ where: membership, data: { workEndedAt: new Date(Date.now() - 1000), sendsUntil: new Date(Date.now() + DAY_MS) } });
    expect(await refusal(one())).toBe('403 ACCESS_ENDED');
    await prisma.companyMembership.update({ where: membership, data: { workEndedAt: null, sendsUntil: null } });
    await prisma.employee.update({ where: { id: employeeId }, data: { reportsToId: null } });
    expect(await refusal(one())).toBe('404 PERSON_NOT_FOUND');
    await switchPayroll(true);
    const known = (await prisma.hrPunch.findMany({ where: { employeeId } })).map(({ id }) => id);
    for (const [route, sent] of Object.entries(calls)) {
      const res = await sent(colleague);
      if (NOT_THEIRS[route]) expect([route, `${res.status} ${res.body.error?.code}`]).toEqual([route, NOT_THEIRS[route]]);
      else expect([route, res.status]).toEqual([route, MAKES_ONE.includes(route) ? 201 : 200]);
      for (const id of [employeeId, staffId, request0, leaveId, permissionId, payslip, ...known]) expect(res.text).not.toContain(id);
    }
    expect(await prisma.hrPunch.count({ where: { employeeId: theirEmployee } })).toBe(1);
    expect(await prisma.hrPunch.count({ where: { employeeId } })).toBe(known.length);
    expect(await ask({ token: staff, headers: HR_APP })).toEqual({ ...all('200 undefined'), ...Object.fromEntries(MAKES_ONE.map((route) => [route, '201 undefined'])) });
    expect(await prisma.hrCorrectionRequest.findMany({ where: { companyId }, select: { employeeId: true, status: true }, orderBy: { status: 'asc' } })).toEqual([{ employeeId: theirEmployee, status: 'WAITING' }, { employeeId, status: 'CANCELLED' }]);
    await switchPayroll(false);
    await app.get(FeatureFlagsService).setEnabled(companyId, 'hr-face', false);
  });

  it('the migration gives the right to see photos and map points to the Owner alone', async () => {
    if (!E2E_DB_ENABLED) return;
    const sql = readFileSync(join(__dirname, '../prisma/migrations/20270708000000_hr_check_in/migration.sql'), 'utf8');
    const done = new Error('done');
    await prisma.$transaction(async (tx) => {
      const before = await tx.role.findMany({ select: { id: true, name: true, permissions: true } });
      for (const { id, permissions } of before) await tx.role.update({ where: { id }, data: { permissions: (permissions as string[]).filter((right) => right !== 'attendance:private') } });
      for (let run = 0; run < 2; run += 1) await tx.$executeRawUnsafe(`DO $run$ BEGIN EXECUTE $script$${sql}$script$; END $run$`);
      await tx.$executeRawUnsafe(`SELECT set_config('app.allow_unscoped_access', 'true', true)`);
      const holders = await tx.role.findMany({ where: { permissions: { array_contains: ['attendance:private'] } }, select: { name: true, permissions: true } });
      expect(holders.map(({ name }) => name)).toEqual(['OWNER']);
      expect((holders[0].permissions as string[]).filter((right) => right === 'attendance:private')).toHaveLength(1);
      throw done;
    }, { timeout: 60_000 }).catch((error: unknown) => { if (error !== done) throw error; });
  });

  it('the rule of a person: read with the right to read, changed with the right to change, closed to staff logins', async () => {
    if (!E2E_DB_ENABLED) return;
    const path = `check-in-rules/${employeeId}`;
    const rule = { way: 'PHONE', shopIds: [], outside: true, from: day(0), reason: 'Field staff' };
    const saved = data<{ id: string }>(await call('post', path, rule).expect(201));
    expect(saved).toEqual({ id: expect.any(String), way: 'PHONE', shops: [], outside: true, from: day(0), reason: 'Field staff' });
    const coming = data<{ id: string }>(await call('post', path, { ...rule, way: 'HR_MARKS', outside: false, from: day(10) }).expect(201));
    const shown = { now: saved, coming: [coming], earlier: [], under18: false, birthDateKnown: false, homeShop: { id: shopId, name: 'Main shop' } };
    expect(data(await call('get', path).expect(200))).toEqual(shown);
    expect(data(await call('get', path, undefined, accountant).expect(200))).toEqual({ ...shown, now: { ...saved, reason: null }, coming: [{ ...coming, reason: null }] });
    await call('post', path, rule, accountant).expect(403);
    await call('delete', `${path}/${coming.id}`, undefined, accountant).expect(403);
    await call('get', path, undefined, staff).expect(403);
    expect((await call('post', path, { ...rule, reason: '' }).expect(400)).body.error).toMatchObject({ message: 'Write why.', details: { field: 'reason' } });

    // Outside the shop is allowed now.
    expect(data<{ punch: object }>(await send(punch({ kind: 'OUT', location: { ...LOCATION, latitude: 13.0854 } })).expect(201)).punch).toMatchObject({ state: 'COUNTED', marks: [], place: 'OUTSIDE', distance: null });
    expect(data(await call('delete', `${path}/${coming.id}`).expect(200))).toEqual({ ok: true });
    await call('delete', `${path}/${saved.id}`).expect(409);
    const lines = data<{ action: string }[]>(await call('get', `hr-history?kind=setup&employeeId=${employeeId}`).expect(200));
    expect(lines.map((line) => line.action)).toEqual(['CHECK_IN_RULE_TAKEN_BACK', 'CHECK_IN_RULE_SET', 'CHECK_IN_RULE_SET']);
  });

  it('the attendance pages: each address with what it answers, for the Owner and nobody without the right to change people', async () => {
    if (!E2E_DB_ENABLED) return;
    const { punch: { id } } = data<{ punch: { id: string } }>(await send(punch()).expect(201));
    await sendPhoto(id).expect(200);
    const yesterday = { employeeId, date: day(-1) };
    const correction = { days: [yesterday], change: { kind: 'RESULT', first: 'PRESENT', second: 'ABSENT' }, reason: 'Was at the fair', preview: false };
    const person = { employeeId, name: 'Asha', employeeCode: 'E-1', designation: null, shop: { id: shopId, name: 'Main shop' } };

    /** What the Owner hears, once the others were refused. */
    const asOwner = async (status: number, method: 'get' | 'post' | 'delete', path: string, body?: object) => {
      expect([path, await refusal(call(method, path, body, accountant)), await refusal(call(method, path, body, staff))]).toEqual([path, '403 FORBIDDEN', '403 STAFF_NOT_ALLOWED']);
      return call(method, path, body).expect(status);
    };
    const all = data<{ employeeId: string }[]>(await asOwner(200, 'get', `attendance?date=${day(0)}&shopId=${shopId}`));
    expect(all.find((row) => row.employeeId === employeeId)).toMatchObject({ ...person, waiting: expect.any(Boolean), day: { date: day(0), punches: expect.arrayContaining([expect.objectContaining({ id, distance: 0, decision: null })]) } });
    const month = await asOwner(200, 'get', `attendance/month?month=${day(0).slice(0, 7)}&take=100`);
    expect(month.body).toMatchObject({ success: true, data: expect.arrayContaining([expect.objectContaining(person)]), meta: { nextCursor: null, limit: 100, hasMore: false } });
    const ofPerson = `attendance/people/${employeeId}/${day(-1)}`;
    expect(data(await asOwner(200, 'get', ofPerson))).toMatchObject({ ...person, forgottenThisMonth: 0, canChange: true, mayOpenPhotos: true, day: { date: day(-1), corrected: null } });

    expect(data(await asOwner(201, 'post', 'attendance/punches/decide', { ids: [id], verdict: 'ACCEPTED' }))).toMatchObject({ done: 1, results: [{ employeeId, name: 'Asha', date: day(0), ok: true }] });
    const opened = await asOwner(200, 'post', `attendance/punches/${id}/open`);
    expect(opened.headers['cache-control']).toBe('no-store');
    const { photo, point } = data<{ photo: string; point: object }>(opened);
    expect((await sharp(Buffer.from(photo, 'base64')).metadata()).format).toBe('jpeg');
    expect(point).toEqual({ latitude: LOCATION.latitude, longitude: LOCATION.longitude, accuracy: LOCATION.accuracy });
    expect(data(await asOwner(201, 'post', 'attendance/ends/confirm', { days: [{ ...yesterday, time: new Date().toISOString() }] }))).toMatchObject({ done: 0, results: [{ ...yesterday, ok: false, problem: expect.stringContaining('no automatic end') }] });
    // What HR saw goes back with the change: another day than that one is not saved.
    const { results: [{ seen }] } = data<{ results: { seen: string }[] }>(await call('post', 'attendance/corrections', { ...correction, reason: undefined, preview: true }).expect(201));
    const saw = (what: string) => ({ ...correction, days: [{ ...yesterday, seen: what }] });
    expect(data(await call('post', 'attendance/corrections', saw('another day')).expect(201))).toMatchObject({ done: 0, results: [{ ok: false, problem: expect.stringContaining('has changed since you looked') }] });
    expect(data(await asOwner(201, 'post', 'attendance/corrections', saw(seen)))).toMatchObject({ done: 1, results: [{ ...yesterday, ok: true, after: { first: 'PRESENT', second: 'ABSENT', corrected: true } }] });
    expect((await call('post', 'attendance/corrections', { ...correction, reason: '' }).expect(400)).body.error).toMatchObject({ message: 'Write why.', details: { field: 'reason' } });
    const { day: { corrected } } = data<{ day: { corrected: { result: { id: string } } } }>(await call('get', ofPerson).expect(200));
    await asOwner(409, 'post', `attendance/corrections/${corrected.result.id}/keep`);
    await call('post', `attendance/corrections/${corrected.result.id}/keep`, { seen: 5 }).expect(400);
    expect(data(await asOwner(200, 'delete', `attendance/corrections/${corrected.result.id}`))).toEqual({ ok: true });
    await asOwner(409, 'post', `${ofPerson}/keep`, { reason: 'Nobody worked', seen });
    expect((await call('post', `${ofPerson}/keep`, { seen }).expect(400)).body.error).toMatchObject({ message: 'Write why.', details: { field: 'reason' } });
    expect(data(await asOwner(201, 'post', 'attendance/exported', { from: day(-3), to: day(0), people: all.length }))).toEqual({ ok: true });

    // What waits for HR, and a request of the person from the app to the answer they read.
    const ask = { key: randomUUID(), date: day(-1), checkIn: '09:10', checkOut: '18:05', reason: 'I was at the fair' };
    const { id: requestId } = data<{ id: string }>(await call('post', 'hr/me/corrections', ask, staff).set(HR_APP).expect(201));
    const counted = data<{ total: number; kinds: Record<string, number> }>(await asOwner(200, 'get', 'hr-approvals/counts'));
    const list = await asOwner(200, 'get', 'hr-approvals?take=100');
    expect(list.body).toMatchObject({ success: true, data: expect.arrayContaining([expect.objectContaining({ ...person, id: requestId, kind: 'CORRECTION', date: day(-1), onlyOwner: false })]), meta: { nextCursor: null, limit: 100, hasMore: false } });
    expect(counted.total).toBe((list.body as { data: unknown[] }).data.length);
    expect(data<{ request: object }>(await call('get', ofPerson).expect(200)).request).toMatchObject({ id: requestId, reason: ask.reason });
    expect(data(await asOwner(201, 'post', 'hr-approvals/corrections/decide', { ids: [requestId], decision: 'APPROVED', comment: 'Thank you' }))).toMatchObject({ done: 1, results: [{ ...yesterday, ok: true, after: { corrected: true } }] });
    expect(data<object[]>(await asOwner(200, 'get', 'hr-approvals?tab=DECIDED&kind=CORRECTION'))[0]).toMatchObject({ ...person, id: requestId, decision: 'APPROVED', comment: 'Thank you' });
    expect(data<object[]>(await call('get', 'hr/me/corrections', undefined, staff).set(HR_APP).expect(200))[0]).toMatchObject({ id: requestId, status: 'APPROVED', steps: [{ kind: 'SENT' }, { kind: 'APPROVED', as: 'OWNER', comment: 'Thank you' }] });
    // The other switches of HR do not open it.
    await app.get(FeatureFlagsService).setEnabled(companyId, 'hr-attendance', false);
    for (const path of ['hr-approvals', 'hr-approvals/counts']) await call('get', path).expect(403);
    await call('post', 'hr-approvals/corrections/decide', { ids: [requestId], decision: 'APPROVED' }).expect(403);
    await app.get(FeatureFlagsService).setEnabled(companyId, 'hr-attendance', true);
  });

  it('the own record shows what HR entered, and hides the numbers, also of somebody whose pay only the Owner sees', async () => {
    if (!E2E_DB_ENABLED) return;
    const profile = async () => call('get', 'hr/me/profile', undefined, staff).set(HR_APP).expect(200);
    const managerId = data<{ id: string }>(await call('post', 'employees', { name: 'Meena', employeeCode: 'E-9', shopId }).expect(201)).id;
    // The company has a privacy notice: the bank account is entered after their yes.
    const { id: noticeId } = data<{ id: string }>(await call('get', 'hr/me/notice', undefined, staff).set(HR_APP).expect(200));
    await call('post', 'hr/me/notice/answers', { key: randomUUID(), noticeId, language: 'EN', answer: 'READ', bank: 'YES' }, staff).set(HR_APP).expect(200);
    await call('patch', `employees/${employeeId}`, {
      designation: 'Cashier', reportsToId: managerId, phone: '98400 01234', email: 'asha@example.com', address: '7, 2nd Street, Chennai',
      panNumber: 'ABCDE1234F', bankAccountName: 'Asha', bankAccountNumber: '123456789036', bankIfsc: 'HDFC0000123',
    }).expect(200);
    const shown = {
      code: 'E-1', name: 'Asha', designation: 'Cashier', shop: 'Main shop', department: null, manager: 'Meena', joiningDate: day(-3),
      mobile: '+91 ••••• •1234', email: 'as•••@example.com', address: '7, 2nd Street, Chennai', pan: '•••• 234F', bankAccount: '•••• 9036',
    };
    const res = await profile();
    expect(data(res)).toEqual(shown);
    for (const whole of ['ABCDE1234F', '123456789036', '98400', 'asha@example.com']) expect(res.text).not.toContain(whole);
    await prisma.employee.update({ where: { id: employeeId }, data: { payHiddenAt: new Date() } });
    expect(data(await profile())).toEqual(shown);
    // Another account from today on, before the hourly job has brought it into the record.
    const { id: _, ...line } = await prisma.hrBankAccount.findFirstOrThrow({ where: { employeeId, way: 'BANK' } });
    await prisma.hrBankAccount.create({ data: { ...line, hint: '7777', validFrom: new Date(day(0)), enteredAt: new Date(), applied: false } });
    expect(data(await profile())).toEqual({ ...shown, bankAccount: '•••• 7777' });
  });

  it('for 30 days after the end of the plan check-ins and their photos are taken, and nothing else is saved', async () => {
    if (!E2E_DB_ENABLED) return;
    const { subscriptionEndsAt } = await prisma.company.findUniqueOrThrow({ where: { id: companyId } });
    const endsAt = async (time: Date | null, subscriptionStatus: SubscriptionStatus = SubscriptionStatus.EXPIRED) => {
      await prisma.company.update({ where: { id: companyId }, data: { subscriptionEndsAt: time, subscriptionStatus } });
      app.get(SubscriptionService).clearWriteBlockCache(companyId);
    };
    const correction = () => call('post', 'hr/me/corrections', { key: randomUUID(), date: day(-2), checkIn: '09:00', checkOut: '18:00', reason: 'x' }, staff).set(HR_APP);
    // Its files have a limit of space.
    const space = await prisma.companySetting.create({ data: { companyId, key: 'tenant-quota-overrides-v1', value: JSON.stringify({ storage_bytes: { limit: 100_000_000, period: 'lifetime', mode: 'soft' } }) } });
    try {
      await endsAt(new Date(Date.now() - 29 * DAY_MS));
      const { punch: { id } } = data<{ punch: { id: string } }>(await send(punch()).expect(201));
      expect(data(await sendPhoto(id).expect(200))).toEqual({ photo: 'HERE' });
      await call('get', 'hr/me/attendance', undefined, staff).set(HR_APP).expect(200);
      expect(await refusal(correction())).toBe('403 SUBSCRIPTION_READ_ONLY');
      expect(await refusal(call('patch', `employees/${employeeId}`, { designation: 'x' }))).toBe('403 SUBSCRIPTION_READ_ONLY');
      await endsAt(new Date(Date.now() - 30 * DAY_MS));
      expect(await refusal(send(punch()))).toBe('403 SUBSCRIPTION_READ_ONLY');
      expect(await refusal(sendPhoto(id))).toBe('403 SUBSCRIPTION_READ_ONLY');
    } finally {
      await prisma.companySetting.delete({ where: { id: space.id } });
      await endsAt(subscriptionEndsAt, SubscriptionStatus.ACTIVE);
    }
  });
});
