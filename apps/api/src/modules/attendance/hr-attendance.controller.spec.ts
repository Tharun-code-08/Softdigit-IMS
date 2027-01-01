import { type ExecutionContext, type INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { HrOffice } from '../../common/auth/hr-office.service';
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { AttendanceChangesService } from './attendance-changes.service';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { OpenPunchService } from './open-punch.service';

const ID = '7c0e6d2a-1111-4222-8333-944444444444';
const OTHER = '7c0e6d2a-1111-4222-8333-955555555555';
const RIGHTS = ['employee:read', 'employee:write', 'attendance:private'];
const signedIn: Record<string, unknown> = {};

/** Stands in for sign-in. */
@Injectable()
class SignInGuard {
  canActivate(context: ExecutionContext) {
    context.switchToHttp().getRequest().user = { id: 'u1', companyId: 'c1', role: 'OWNER', permissions: RIGHTS, ...signedIn };
    return true;
  }
}

const DAY = { employeeId: ID, date: '2026-12-24' };
const DECIDE = { ids: [ID, OTHER], verdict: 'REJECTED', reason: 'Not you' };
const CONFIRM = { days: [{ ...DAY, time: '2026-12-24T12:30:00.000Z' }] };
const TIMES = { days: [DAY], change: { kind: 'TIMES', checkIn: '09:00', checkOut: '18:00' }, reason: 'Phone was empty', preview: false };
const RESULT = { ...TIMES, change: { kind: 'RESULT', first: 'PRESENT', second: 'UNPAID_LEAVE' } };
const KEEP_DAY = { reason: 'Nobody worked', seen: 'as-seen' };
const EXPORTED = { from: '2026-12-01', to: '2026-12-31', shopId: 'none', people: 12 };
const ids = (count: number) => Array.from({ length: count }, (_, n) => `7c0e6d2a-1111-4222-8333-${String(n).padStart(12, '0')}`);

describe('the attendance pages over HTTP', () => {
  let app: INestApplication;
  const isEnabled = jest.fn();
  const attendance = { ofDay: jest.fn(), ofMonth: jest.fn(), ofPerson: jest.fn(), exported: jest.fn() };
  const changes = { decide: jest.fn(), confirm: jest.fn(), correct: jest.fn(), undo: jest.fn(), keep: jest.fn(), keepDay: jest.fn() };
  const punches = { open: jest.fn() };
  const mocks = [attendance, changes, punches].flatMap((service) => Object.values(service) as jest.Mock[]);
  const call = (method: 'get' | 'post' | 'delete', path: string, body?: unknown) => request(app.getHttpServer())[method](`/api/v1/attendance${path}`).send(body as object);
  const caller = expect.objectContaining({ id: 'u1' });

  const READS: [string, string][] = [['ofDay', '?date=2026-12-24'], ['ofMonth', '/month?month=2026-12'], ['ofPerson', `/people/${ID}/2026-12-24`]];
  const WRITES: [string, 'post' | 'delete', string, object | undefined, number][] = [
    ['decide', 'post', '/punches/decide', DECIDE, 201],
    ['open', 'post', `/punches/${ID}/open`, undefined, 200],
    ['confirm', 'post', '/ends/confirm', CONFIRM, 201],
    ['correct', 'post', '/corrections', TIMES, 201],
    ['undo', 'delete', `/corrections/${ID}`, undefined, 200],
    ['keep', 'post', `/corrections/${ID}/keep`, undefined, 201],
    ['keepDay', 'post', `/people/${ID}/2026-12-24/keep`, KEEP_DAY, 201],
    ['exported', 'post', '/exported', EXPORTED, 201],
  ];
  /** The status of every address, by the name of what it calls. */
  const everything = async () => Object.fromEntries([
    ...(await Promise.all(READS.map(async ([name, path]) => [name, (await call('get', path)).status]))),
    ...(await Promise.all(WRITES.map(async ([name, method, path, body]) => [name, (await call(method, path, body)).status]))),
  ]);
  const all = (status: number, names = [...READS, ...WRITES].map(([name]) => name)) => Object.fromEntries(names.map((name) => [name, status]));
  const calls = () => mocks.reduce((sum, mock) => sum + mock.mock.calls.length, 0);

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AttendanceController],
      providers: [
        { provide: FeatureFlagsService, useValue: { isEnabled } },
        HrOffice,
        { provide: AttendanceService, useValue: attendance },
        { provide: AttendanceChangesService, useValue: changes },
        { provide: OpenPunchService, useValue: punches },
        { provide: APP_GUARD, useClass: SignInGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
      ],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    // As in main.ts.
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });

  beforeEach(() => {
    for (const key of Object.keys(signedIn)) delete signedIn[key];
    isEnabled.mockReset().mockResolvedValue(true);
    for (const mock of mocks) mock.mockReset().mockResolvedValue({ ok: true });
  });

  afterAll(() => app.close());

  describe('who may call them', () => {
    it('needs the right to change people for everything, also for reading', async () => {
      signedIn.permissions = ['employee:read', 'attendance:private', 'payroll:manage'];
      expect(await everything()).toEqual(all(403));
      expect(calls()).toBe(0);
    });

    it('needs a right of its own for photos and map points', async () => {
      signedIn.permissions = ['employee:read', 'employee:write'];
      const { open, ...others } = await everything();
      expect(open).toBe(403);
      expect(new Set(Object.values(others))).toEqual(new Set([200, 201]));
      expect(punches.open).not.toHaveBeenCalled();
    });

    it('is closed while attendance is off', async () => {
      isEnabled.mockResolvedValue(false);
      expect(await everything()).toEqual(all(403));
      expect(calls()).toBe(0);
    });

    it.each(['apiKeyId', 'supportSessionId'])('changes nothing and opens nothing with %s', async (kind) => {
      signedIn[kind] = 'x';
      expect(await everything()).toEqual({ ...all(200, READS.map(([name]) => name)), ...all(403, WRITES.map(([name]) => name)) });
      expect(calls()).toBe(READS.length);
    });
  });

  it('what is asked for goes on as it was sent', async () => {
    await call('get', '?date=2026-12-24').expect(200);
    expect(attendance.ofDay).toHaveBeenLastCalledWith(caller, { date: '2026-12-24' });
    for (const shopId of [ID, 'none']) {
      await call('get', `?date=2026-12-24&shopId=${shopId}`).expect(200);
      expect(attendance.ofDay).toHaveBeenLastCalledWith(caller, { date: '2026-12-24', shopId });
    }
    await call('get', `/month?month=2026-12&shopId=none&cursor=${ID}&take=5`).expect(200);
    expect(attendance.ofMonth).toHaveBeenLastCalledWith(caller, { month: '2026-12', shopId: 'none', cursor: ID, take: 5 });
    await call('get', `/month?month=2026-12&employeeId=${OTHER}`).expect(200);
    expect(attendance.ofMonth).toHaveBeenLastCalledWith(caller, { month: '2026-12', employeeId: OTHER });
    await call('get', `/people/${ID}/2026-12-24`).expect(200);
    expect(attendance.ofPerson).toHaveBeenLastCalledWith(caller, ID, '2026-12-24');
  });

  it('what is changed goes on as it was sent, the reason tidied', async () => {
    await call('post', '/punches/decide', { ...DECIDE, reason: '  Not \n you ' }).expect(201);
    expect(changes.decide).toHaveBeenLastCalledWith(caller, DECIDE);
    await call('post', '/ends/confirm', CONFIRM).expect(201);
    expect(changes.confirm).toHaveBeenLastCalledWith(caller, CONFIRM);
    for (const body of [TIMES, RESULT, { ...TIMES, days: [{ ...DAY, seen: 'as-seen' }] }, { ...TIMES, reason: undefined, preview: true }]) {
      await call('post', '/corrections', body).expect(201);
      expect(changes.correct).toHaveBeenLastCalledWith(caller, JSON.parse(JSON.stringify(body)));
    }
    await call('delete', `/corrections/${ID}`).expect(200);
    expect(changes.undo).toHaveBeenLastCalledWith(caller, ID);
    await call('post', `/corrections/${ID}/keep`).expect(201);
    expect(changes.keep).toHaveBeenLastCalledWith(caller, ID, {});
    await call('post', `/corrections/${ID}/keep`, { seen: 'as-seen' }).expect(201);
    expect(changes.keep).toHaveBeenLastCalledWith(caller, ID, { seen: 'as-seen' });
    await call('post', `/people/${ID}/2026-12-24/keep`, { ...KEEP_DAY, reason: ' Nobody \n worked ' }).expect(201);
    expect(changes.keepDay).toHaveBeenLastCalledWith(caller, DAY, KEEP_DAY);
    await call('post', '/exported', EXPORTED).expect(201);
    expect(attendance.exported).toHaveBeenLastCalledWith(caller, EXPORTED);
  });

  it('no cache keeps a photo', async () => {
    punches.open.mockResolvedValue({ photo: 'eA==', point: null });
    const res = await call('post', `/punches/${ID}/open`).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(punches.open).toHaveBeenCalledWith(caller, ID);
  });

  it('takes 200 at once', async () => {
    await call('post', '/punches/decide', { ...DECIDE, ids: ids(200) }).expect(201);
    await call('post', '/ends/confirm', { days: ids(200).map((employeeId) => ({ ...CONFIRM.days[0], employeeId })) }).expect(201);
    // One person on many days.
    await call('post', '/corrections', { ...TIMES, days: Array.from({ length: 31 }, (_, n) => ({ ...DAY, date: `2026-12-${String(n + 1).padStart(2, '0')}` })) }).expect(201);
  });

  it('names the field that is wrong, in a sentence', async () => {
    const change = (more: object) => ({ ...TIMES, change: { ...TIMES.change, ...more } });
    const keep = `/people/${ID}/2026-12-24/keep`;
    const bad: [string, unknown, string][] = [
      ['/punches/decide', { ...DECIDE, ids: [] }, 'ids'], ['/punches/decide', { ...DECIDE, ids: ids(201) }, 'ids'], ['/punches/decide', { ...DECIDE, ids: [ID, ID] }, 'ids'], ['/punches/decide', { ...DECIDE, ids: ['x'] }, 'ids'],
      ['/punches/decide', { ...DECIDE, ids: ID }, 'ids'], ['/punches/decide', { ...DECIDE, verdict: 'MAYBE' }, 'verdict'], ['/punches/decide', { ...DECIDE, reason: 'x'.repeat(501) }, 'reason'], ['/punches/decide', { ...DECIDE, by: ID }, 'by'],
      ['/ends/confirm', {}, 'days'], ['/ends/confirm', { days: [] }, 'days'], ['/ends/confirm', { days: [CONFIRM.days[0], { ...CONFIRM.days[0], time: '2026-12-24T13:30:00.000Z' }] }, 'days'],
      ['/ends/confirm', { days: ids(201).map((employeeId) => ({ ...CONFIRM.days[0], employeeId })) }, 'days'], ['/ends/confirm', { days: ['x'] }, 'days'], ['/ends/confirm', { days: [null] }, 'days'], ['/ends/confirm', { days: [[]] }, 'days'], ['/corrections', { ...TIMES, days: [[DAY]] }, 'days'],
      ['/ends/confirm', { days: [{ ...CONFIRM.days[0], time: '18:00' }] }, 'time'], ['/ends/confirm', { days: [{ ...DAY }] }, 'time'], ['/ends/confirm', { days: [{ ...CONFIRM.days[0], date: '2026-02-30' }] }, 'date'],
      ['/corrections', { ...TIMES, days: [DAY, { ...DAY, employeeId: 'x' }] }, 'employeeId'], ['/corrections', { ...TIMES, days: [DAY, DAY] }, 'days'], ['/corrections', { ...TIMES, days: [{ ...DAY, name: 'Asha' }] }, 'name'],
      ['/corrections', { ...TIMES, days: [{ ...DAY, seen: null }] }, 'seen'], [`/corrections/${ID}/keep`, { seen: 5 }, 'seen'],
      [keep, { seen: 'x' }, 'reason'], [keep, { ...KEEP_DAY, reason: '  ' }, 'reason'], [keep, { ...KEEP_DAY, reason: 5 }, 'reason'], [keep, { ...KEEP_DAY, reason: 'x'.repeat(501) }, 'reason'],
      [keep, { reason: 'x' }, 'seen'], [keep, { ...KEEP_DAY, seen: '' }, 'seen'], [keep, { ...KEEP_DAY, seen: null }, 'seen'], [keep, { ...KEEP_DAY, seen: 'x'.repeat(101) }, 'seen'],
      ['/people/x/2026-12-24/keep', KEEP_DAY, 'employeeId'], [`/people/${ID}/today/keep`, KEEP_DAY, 'date'],
      ['/corrections', { ...TIMES, change: undefined }, 'change'], ['/corrections', { ...TIMES, change: null }, 'change'], ['/corrections', { ...TIMES, change: [] }, 'change'], ['/corrections', { ...TIMES, change: 'ABSENT' }, 'change'],
      ['/corrections', change({ kind: 'LEAVE' }), 'kind'], ['/corrections', change({ checkIn: '9:00' }), 'checkIn'], ['/corrections', change({ checkIn: '24:00' }), 'checkIn'], ['/corrections', change({ checkOut: null }), 'checkOut'], ['/corrections', change({ checkOut: '' }), 'checkOut'],
      ['/corrections', { ...RESULT, change: { ...RESULT.change, first: 'LEAVE' } }, 'first'], ['/corrections', { ...RESULT, change: { ...RESULT.change, second: 'OFF' } }, 'second'],
      ['/corrections', { ...TIMES, reason: 5 }, 'reason'], ['/corrections', { ...TIMES, preview: undefined }, 'preview'], ['/corrections', { ...TIMES, preview: 'false' }, 'preview'],
      ['/exported', { ...EXPORTED, from: '01/12/2026' }, 'from'], ['/exported', { ...EXPORTED, to: undefined }, 'to'], ['/exported', { ...EXPORTED, shopId: 'x' }, 'shopId'], ['/exported', { ...EXPORTED, people: -1 }, 'people'], ['/exported', { ...EXPORTED, people: '12' }, 'people'],
    ];
    for (const [path, body, field] of bad) {
      const { status, body: answer } = await call('post', path, body);
      expect([path, JSON.stringify(body)?.slice(0, 200), status, answer.error?.details?.field]).toEqual([path, JSON.stringify(body)?.slice(0, 200), 400, field]);
      expect(answer.error.message).toMatch(/^[A-Z].*[.]$/);
    }
    for (const reason of [undefined, '', ' ', 5]) expect((await call('post', keep, { ...KEEP_DAY, reason })).body.error.message).toBe('Write why.');
    const badQueries: [string, string][] = [
      ['', 'date'], ['?date=2026-02-30', 'date'], ['?date=0999-12-24', 'date'], ['?date=9999-12-31', 'date'], ['?date=2026-12-24&shopId=x', 'shopId'], ['?date=2026-12-24&search=a', 'search'],
      ['/month', 'month'], ['/month?month=2026-13', 'month'], ['/month?month=2026-12-01', 'month'], ['/month?month=2026-12&take=101', 'take'], ['/month?month=2026-12&take=0', 'take'], ['/month?month=2026-12&cursor=x', 'cursor'], ['/month?month=2026-12&employeeId=x', 'employeeId'], ['/month?month=2026-12&employeeId=', 'employeeId'],
      ['/people/x/2026-12-24', 'employeeId'], [`/people/${ID}/today`, 'date'],
    ];
    for (const [path, field] of badQueries) expect([path, (await call('get', path).expect(400)).body.error.details?.field]).toEqual([path, field]);
    for (const path of ['/punches/x/open', '/corrections/x/keep']) await call('post', path).expect(400);
    await call('delete', '/corrections/x').expect(400);
    expect(calls()).toBe(0);
  });
});
