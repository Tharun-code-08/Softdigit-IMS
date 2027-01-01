import { type INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import request = require('supertest');
import { SecurityThrottlerGuard } from '../../common/security/security-throttler.guard';
import { namedThrottlers } from '../../common/throttler/named-throttlers';
import { ThrottlerRedisStorage } from '../../common/throttler/throttler-redis.storage';
import { MyAttendanceController } from '../attendance/my-attendance.controller';
import { MyCorrectionsController } from '../attendance/my-corrections.controller';
import { PunchesController } from '../attendance/punches.controller';
import { TeamTodayController } from '../attendance/team-today.controller';
import { AuthController } from '../auth/auth.controller';
import { MyLeaveController } from '../hr-leave/my-leave.controller';
import { TeamController } from '../hr-leave/team.controller';
import { MyNoticesController } from '../hr-messages/my-notices.controller';
import { NotificationChoicesController } from '../hr-messages/notification-choices.controller';
import { PushTokenController } from '../hr-messages/push-token.controller';
import { MyNoticeController } from '../hr-notice/my-notice.controller';
import { MyPermissionController } from '../hr-permission/my-permission.controller';
import { HealthController } from '../health/health.controller';
import { MyPayslipsController } from '../payroll/payslips/my-payslips.controller';
import { HrAppController } from './hr-app.controller';
import { MyProfileController } from './my-profile.controller';

/** Counts as the script in ThrottlerRedisStorage does: a counter for each key, and a block once it is above the limit. */
function countingRedis() {
  const [hits, blocked] = [new Map<string, number>(), new Set<string>()];
  return {
    clear: () => { hits.clear(); blocked.clear(); },
    eval: async (_script: string, _keys: number, hitsKey: string, blockKey: string, ttl: string, limit: string, blockMs: string) => {
      if (blocked.has(blockKey)) return [hits.get(hitsKey) ?? 0, 0, Number(blockMs)];
      const count = (hits.get(hitsKey) ?? 0) + 1;
      hits.set(hitsKey, count);
      if (count <= Number(limit)) return [count, Number(ttl), 0];
      blocked.add(blockKey);
      return [count, 0, Number(blockMs)];
    },
  };
}

const KEY = '7c0e6d2a-1111-4222-8333-944444444444';
const PUNCH = { key: KEY, kind: 'IN', secondsAgo: 4.2, timeSure: true, phoneTime: '2026-12-24T08:58:03.120+05:30', location: null, noLocation: 'OFF', photo: true };

const HR_APP = { 'X-Client': 'hr-app', 'X-Device-Id': 'device-hr-app-1' };
const BUSINESS_APP = { 'X-Client': 'mobile-app', 'X-Device-Id': 'device-business-app-1' };

const LEAVE = { typeId: KEY, from: '2027-01-04', to: '2027-01-05', part: 'WHOLE' };

/** The budgets and the guard of the server, with addresses that do nothing behind them. */
describe('how often one internet address may call the HR app', () => {
  let app: INestApplication;
  const redis = countingRedis();
  const http = () => request(app.getHttpServer());
  const calls = {
    start: () => http().get('/hr-app/start'),
    attendance: () => http().get('/hr/me/attendance'),
    days: () => http().get('/hr/me/days?from=2026-12-01&to=2026-12-31'),
    checkIn: () => http().post('/hr/me/punches').send(PUNCH),
    photo: () => http().post(`/hr/me/punches/${KEY}/photo`).attach('photo', Buffer.from('x'), 'photo.jpg'),
    keepPhone: () => http().put('/hr/me/push-token').send({ token: 'token-of-a-phone' }),
    forgetPhone: () => http().delete('/hr/me/push-token'),
    corrections: () => http().get('/hr/me/corrections'),
    askCorrection: () => http().post('/hr/me/corrections').send({ key: KEY, date: '2026-12-24', checkOut: '19:05', reason: 'x' }),
    cancelCorrection: () => http().post(`/hr/me/corrections/${KEY}/cancel`),
    leave: () => http().get('/hr/me/leave'),
    permission: () => http().get('/hr/me/permission'),
    askLeave: () => http().post('/hr/me/leave').send({ ...LEAVE, key: KEY, reason: 'x', phoneTime: PUNCH.phoneTime }),
    team: () => http().get('/hr/team/requests'),
    teamToday: () => http().get('/hr/team/today'),
    onTime: () => http().get('/hr/team/on-time?range=WEEK'),
    member: () => http().get(`/hr/team/people/${KEY}?month=2026-12`),
    decide: () => http().post(`/hr/team/requests/${KEY}/decide`).send({ decision: 'REJECTED', comment: 'x' }),
    notice: () => http().get('/hr/me/notice'),
    answer: () => http().post('/hr/me/notice/answers').send({ key: KEY, noticeId: KEY, language: 'EN', answer: 'READ' }),
    messages: () => http().get('/hr/me/notices'),
    profile: () => http().get('/hr/me/profile'),
    openMessage: () => http().post(`/hr/me/notices/${KEY}/opened`),
    choices: () => http().get('/hr/me/notification-choices'),
    choose: () => http().post('/hr/me/notification-choices/GENERAL').send({ on: true }),
    payslips: () => http().get('/hr/me/payslips'),
    payslipPdf: () => http().get(`/hr/me/payslips/${KEY}/pdf`),
    renewal: () => http().post('/auth/mobile/refresh').send({ refreshToken: 'token' }),
    code: () => http().post('/auth/mobile/phone/start').set(HR_APP).send({ phone: '9876543210' }),
    signIn: () => http().post('/auth/mobile/phone/verify').set(HR_APP).send({ ticket: 'ticket', code: '000000' }),
    emailCode: () => http().post('/auth/mobile/phone/email/verify').set(HR_APP).send({ ticket: 'ticket', code: '000000' }),
    codeElsewhere: () => http().post('/auth/mobile/phone/start').set({ ...HR_APP, 'X-Client': 'something-else' }).send({ phone: '9876543210' }),
    codeInBusinessApp: () => http().post('/auth/mobile/phone/start').set(BUSINESS_APP).send({ phone: '9876543210' }),
    signInInBusinessApp: () => http().post('/auth/mobile/phone/verify').set(BUSINESS_APP).send({ ticket: 'ticket', code: '000000' }),
    emailCodeInBusinessApp: () => http().post('/auth/mobile/phone/email/verify').set(BUSINESS_APP).send({ ticket: 'ticket', code: '000000' }),
    signUpCodeInBusinessApp: () => http().post('/auth/mobile/signup/phone/start').set(BUSINESS_APP).send({ ticket: 'ticket', phone: '9876543210' }),
    signUpCodeElsewhere: () => http().post('/auth/mobile/signup/phone/start').send({ ticket: 'ticket', phone: '9876543210' }),
    signInElsewhere: () => http().post('/auth/mobile/phone/verify').send({ ticket: 'ticket', code: '000000' }),
    emailCodeElsewhere: () => http().post('/auth/mobile/phone/email/verify').send({ ticket: 'ticket', code: '000000' }),
    login: () => http().post('/auth/mobile/login').send({ email: 'person@example.com', password: 'x' }),
    me: () => http().get('/auth/me'),
    health: () => http().get('/health'),
    live: () => http().get('/health/live'),
    ready: () => http().get('/health/ready'),
  };
  /** Sends as many, 20 at a time. How many of them the limit refused. */
  const refused = async (name: keyof typeof calls, times: number) => {
    let count = 0;
    for (let sent = 0; sent < times; sent += 20) {
      const answers = await Promise.all(Array.from({ length: Math.min(20, times - sent) }, () => calls[name]()));
      count += answers.filter(({ status }) => status === 429).length;
    }
    return count;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      // The numbers of a server without settings of its own.
      imports: [ThrottlerModule.forRoot({ storage: new ThrottlerRedisStorage(redis as never), throttlers: namedThrottlers({ get: () => undefined }) })],
      controllers: [HealthController, HrAppController, MyProfileController, PunchesController, MyAttendanceController, MyCorrectionsController, MyLeaveController, MyPermissionController, TeamController, TeamTodayController, MyNoticeController, MyNoticesController, NotificationChoicesController, PushTokenController, MyPayslipsController, AuthController],
      providers: [{ provide: APP_GUARD, useClass: SecurityThrottlerGuard }],
    })
      .useMocker(() => new Proxy({}, { get: (_, name) => (name === 'then' ? undefined : async () => ({ accessToken: 'a', refreshCookieValue: 'r', user: {} })) }))
      .compile();
    app = module.createNestApplication();
    // On one connection each time, so that all come from the same address.
    await app.listen(0, '127.0.0.1');
  });
  beforeEach(() => redis.clear());
  afterAll(() => app.close());

  it('a whole shop in one minute: 60 sign-ins, 100 check-ins with photos, 60 starts and 60 renewals', async () => {
    const shop = { code: 60, signIn: 60, checkIn: 100, photo: 100, start: 60, renewal: 60, attendance: 100, days: 60 } as const;
    for (const [name, times] of Object.entries(shop)) expect([name, await refused(name as keyof typeof shop, times)]).toEqual([name, 0]);
  }, 60_000);

  it('and still a limit on each of them, counted alone', async () => {
    const limits = { start: 600, attendance: 600, days: 600, checkIn: 600, photo: 600, corrections: 600, askCorrection: 600, cancelCorrection: 600, leave: 600, permission: 600, askLeave: 600, team: 600, teamToday: 600, onTime: 600, member: 600, decide: 600, notice: 600, answer: 600, profile: 600, choices: 600, choose: 600, payslips: 600, payslipPdf: 600, renewal: 300, code: 60, signIn: 60, emailCode: 60 } as const;
    for (const [name, limit] of Object.entries(limits)) expect([name, await refused(name as keyof typeof limits, limit), await refused(name as keyof typeof limits, 2)]).toEqual([name, 0, 2]);
  }, 120_000);

  it('whether the server is there has no limit: the app asks before each renewal', async () => {
    expect([await refused('live', 700), await refused('health', 700)]).toEqual([0, 0]);
    // This one asks the database and Redis.
    expect([await refused('ready', 120), await refused('ready', 1)]).toEqual([0, 1]);
  }, 60_000);

  it('a sign-in with a number from another app or without one: a limit of its own, and the HR app is counted apart', async () => {
    const steps = [['code', 'codeElsewhere', 5], ['signIn', 'signInElsewhere', 10], ['emailCode', 'emailCodeElsewhere', 10]] as const;
    for (const [inHrApp, elsewhere, limit] of steps) {
      expect([elsewhere, await refused(inHrApp, 30), await refused(elsewhere, limit), await refused(elsewhere, 1), await refused(inHrApp, 30)]).toEqual([elsewhere, 0, 0, 1, 0]);
    }
  }, 60_000);

  it('the business app has the same higher limit for these steps, counted apart from the HR app and from the rest', async () => {
    const steps = [['code', 'codeInBusinessApp', 'codeElsewhere', 5], ['signIn', 'signInInBusinessApp', 'signInElsewhere', 10], ['emailCode', 'emailCodeInBusinessApp', 'emailCodeElsewhere', 10]] as const;
    for (const [inHrApp, inBusinessApp, elsewhere, others] of steps) {
      // 30 from the HR app: each step also has the general limit of 120 a minute for one address, whoever asks.
      expect([inBusinessApp, await refused(inBusinessApp, 60), await refused(inBusinessApp, 1), await refused(inHrApp, 30), await refused(elsewhere, others)]).toEqual([inBusinessApp, 0, 1, 0, 0]);
    }
    expect([await refused('signUpCodeInBusinessApp', 60), await refused('signUpCodeInBusinessApp', 1)]).toEqual([0, 1]);
    expect([await refused('signUpCodeElsewhere', 5), await refused('signUpCodeElsewhere', 1)]).toEqual([0, 1]);
  }, 60_000);

  it('the other addresses keep theirs', async () => {
    expect([await refused('login', 10), await refused('login', 1)]).toEqual([0, 1]);
    expect([await refused('me', 120), await refused('me', 1)]).toEqual([0, 1]);
  }, 60_000);

  it('the address for pushes has a limit like the rest of the HR app', async () => {
    for (const name of ['keepPhone', 'forgetPhone'] as const) expect([name, await refused(name, 600), await refused(name, 2)]).toEqual([name, 0, 2]);
  }, 60_000);
});
