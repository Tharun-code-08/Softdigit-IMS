import { type ExecutionContext, type INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { HrOffice } from '../../common/auth/hr-office.service';
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { ExtraChangesService } from './extra-changes.service';
import { ExtraController } from './extra.controller';
import { ExtraService } from './extra.service';

const ID = '7c0e6d2a-1111-4222-8333-944444444444';
const signedIn: Record<string, unknown> = {};

/** Stands in for sign-in. */
@Injectable()
class SignInGuard {
  canActivate(context: ExecutionContext) {
    context.switchToHttp().getRequest().user = { id: 'u1', companyId: 'c1', role: 'OWNER', permissions: ['employee:read', 'employee:write'], ...signedIn };
    return true;
  }
}

const EXTRA = { employeeId: ID, date: '2027-01-11', part: 'DAY', found: 120, minutes: 120 };
const LESS = { ...EXTRA, date: '2027-01-12', minutes: 0, reason: 'Nobody asked for it' };
const DOUBLE = { employeeId: ID, date: '2027-01-14', choice: 'DOUBLE_PAY', madeBy: 'NONE_MADE' };
const OTHER_DAY = { ...DOUBLE, choice: 'OTHER_DAY', otherDay: '2027-01-13', madeBy: 'PERSON' };
const person = (n: number) => `7c0e6d2a-1111-4222-8333-${String(n).padStart(12, '0')}`;
const many = <T>(count: number, item: T) => ({ items: Array.from({ length: count }, (_, n) => ({ ...item, employeeId: person(n) })) });

describe('the addresses of extra time over HTTP', () => {
  let app: INestApplication;
  const isEnabled = jest.fn();
  const extra = { list: jest.fn() };
  const changes = { confirm: jest.fn(), choose: jest.fn(), takeBack: jest.fn() };
  const mocks: jest.Mock[] = [extra.list, ...Object.values(changes)];
  const call = (method: 'get' | 'post' | 'delete', path: string, body?: unknown) => request(app.getHttpServer())[method](`/api/v1/hr-extra${path}`).send(body as object);
  const caller = expect.objectContaining({ id: 'u1' });
  const everything = async () => [
    await call('get', '?month=2027-01'), await call('post', '/confirm', { items: [EXTRA] }), await call('post', '/holiday-work', { items: [DOUBLE] }), await call('delete', `/holiday-work/${ID}`),
  ].map(({ status, body }) => [status, body.error?.code]);
  const calls = () => mocks.reduce((sum, mock) => sum + mock.mock.calls.length, 0);

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ExtraController],
      providers: [
        { provide: FeatureFlagsService, useValue: { isEnabled } },
        HrOffice,
        { provide: ExtraService, useValue: extra },
        { provide: ExtraChangesService, useValue: changes },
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
    it('needs the right to change people, also for reading', async () => {
      signedIn.permissions = ['employee:read', 'attendance:private', 'payroll:manage'];
      expect((await everything()).map(([status]) => status)).toEqual([403, 403, 403, 403]);
      expect(calls()).toBe(0);
    });

    it('says when it is not switched on, by itself or with all of attendance', async () => {
      isEnabled.mockImplementation(async (_: string, feature: string) => feature !== 'hr-month-close');
      expect(await everything()).toEqual(Array(4).fill([403, 'NOT_SWITCHED_ON']));
      isEnabled.mockImplementation(async (_: string, feature: string) => feature !== 'hr-attendance');
      expect((await call('get', '?month=2027-01').expect(403)).body.error.message).toBe('Attendance is not switched on for your company yet.');
      expect(calls()).toBe(0);
    });

    it('with an HR role in the company only the Owner and HR change something', async () => {
      signedIn.role = 'ADMIN';
      expect((await everything()).slice(1)).toEqual(Array(3).fill([403, 'PEOPLE_READ_ONLY']));
      signedIn.isHr = true;
      expect((await everything()).map(([status]) => status)).toEqual([200, 201, 201, 200]);
    });

    it.each(['apiKeyId', 'supportSessionId'])('changes nothing with %s', async (kind) => {
      signedIn[kind] = 'x';
      expect((await everything()).map(([status]) => status)).toEqual([200, 403, 403, 403]);
      expect(calls()).toBe(1);
    });
  });

  it('what is asked for goes on as it was sent', async () => {
    await call('get', '?month=2027-01').expect(200);
    expect(extra.list).toHaveBeenLastCalledWith(caller, { month: '2027-01' });
    for (const what of ['DAY', 'WEEK', 'HOLIDAY']) {
      const cursor = `2027-01-16|${what}|${ID}`;
      await call('get', `?month=2027-01&shopId=none&kind=EXTRA_TIME&take=5&cursor=${encodeURIComponent(cursor)}`).expect(200);
      expect(extra.list).toHaveBeenLastCalledWith(caller, { month: '2027-01', shopId: 'none', kind: 'EXTRA_TIME', take: 5, cursor });
    }
  });

  it('what is changed goes on as it was sent, the reason tidied and ids as they are stored', async () => {
    await call('post', '/confirm', { items: [{ ...EXTRA, employeeId: ID.toUpperCase() }, { ...LESS, reason: '  Nobody \n asked for it ' }], undecided: true }).expect(201);
    expect(changes.confirm).toHaveBeenLastCalledWith(caller, { items: [EXTRA, LESS], undecided: true });
    await call('post', '/holiday-work', { items: [DOUBLE, { ...OTHER_DAY, date: '2027-01-15' }] }).expect(201);
    expect(changes.choose).toHaveBeenLastCalledWith(caller, { items: [DOUBLE, { ...OTHER_DAY, date: '2027-01-15' }] });
    for (const [query, keeps] of [['', false], ['?keepDayOff=false', false], ['?keepDayOff=true', true]] as const) {
      await call('delete', `/holiday-work/${ID}${query}`).expect(200);
      expect(changes.takeBack).toHaveBeenLastCalledWith(caller, ID, keeps);
    }
    // A day and its week stand on the same Saturday.
    await call('post', '/confirm', { items: [EXTRA, { ...EXTRA, part: 'WEEK' }] }).expect(201);
  });

  it('takes 200 at once', async () => {
    await call('post', '/confirm', many(200, EXTRA)).expect(201);
    await call('post', '/holiday-work', many(200, OTHER_DAY)).expect(201);
  });

  it('names the field that is wrong, in a sentence', async () => {
    const extraOf = (more: object) => ['/confirm', { items: [EXTRA, { ...LESS, ...more }] }] as const;
    const choiceOf = (more: object) => ['/holiday-work', { items: [{ ...OTHER_DAY, ...more }] }] as const;
    const bad: [...(readonly [string, unknown]), string][] = [
      ...['/confirm', '/holiday-work'].flatMap((path) => [{}, { items: [] }, { items: ['x'] }, { items: [null] }, { items: [[]] }, { items: ID }].map((body): [string, unknown, string] => [path, body, 'items'])),
      ['/confirm', many(201, EXTRA), 'items'], ['/holiday-work', many(201, DOUBLE), 'items'],
      ['/confirm', { items: [EXTRA, { ...LESS, date: EXTRA.date }] }, 'items'], ['/confirm', { items: [EXTRA, { ...EXTRA, employeeId: ID.toUpperCase() }] }, 'items'], ['/holiday-work', { items: [DOUBLE, OTHER_DAY] }, 'items'],
      ['/confirm', { items: [EXTRA], undecided: 'true' }, 'undecided'], ['/confirm', { items: [EXTRA], by: ID }, 'by'], [...extraOf({ by: ID }), 'by'],
      [...extraOf({ employeeId: 'x' }), 'employeeId'], [...extraOf({ date: '2027-02-30' }), 'date'], [...extraOf({ part: 'MONTH' }), 'part'],
      [...extraOf({ found: 0 }), 'found'], [...extraOf({ found: '120' }), 'found'], [...extraOf({ found: 1.5 }), 'found'], [...extraOf({ found: undefined }), 'found'], [...extraOf({ found: 99999 }), 'found'],
      [...extraOf({ minutes: -1 }), 'minutes'], [...extraOf({ minutes: undefined }), 'minutes'], [...extraOf({ reason: 5 }), 'reason'], [...extraOf({ reason: 'x'.repeat(501) }), 'reason'],
      // What does not fit together names the list: no single value is wrong.
      [...extraOf({ minutes: 121 }), 'items'], [...extraOf({ reason: undefined }), 'items'], [...extraOf({ reason: ' \n ' }), 'items'],
      [...choiceOf({ otherDay: undefined }), 'items'], [...choiceOf({ madeBy: 'NONE_MADE' }), 'items'], [...choiceOf({ choice: 'DOUBLE_PAY' }), 'items'],
      [...choiceOf({ choice: 'NOTHING' }), 'choice'], [...choiceOf({ madeBy: 'HR' }), 'madeBy'], [...choiceOf({ otherDay: 'Monday' }), 'otherDay'], [...choiceOf({ date: undefined }), 'date'],
    ];
    for (const [path, body, field] of bad) {
      const { status, body: answer } = await call('post', path, body);
      const sent = JSON.stringify(body).slice(0, 300);
      expect([path, sent, status, answer.error?.details?.field]).toEqual([path, sent, 400, field]);
      expect(answer.error.message).toMatch(/^[A-Z].*[.]$/);
    }
    const why = async (path: string, body: unknown) => (await call('post', path, body)).body.error.message;
    expect(await why(...extraOf({ minutes: 121 }))).toBe('Confirm at most the minutes that were found.');
    expect(await why(...extraOf({ reason: undefined }))).toBe('Write why less is confirmed than was found.');
    expect(await why(...choiceOf({ otherDay: undefined }))).toBe('Choose the other day off.');

    const badQueries: [string, string][] = [
      ['', 'month'], ['?month=2027-13', 'month'], ['?month=2027-01-01', 'month'], ['?month=2027-01&shopId=x', 'shopId'], ['?month=2027-01&kind=DAY', 'kind'], ['?month=2027-01&take=0', 'take'], ['?month=2027-01&take=101', 'take'],
      ['?month=2027-01&cursor=x', 'cursor'], [`?month=2027-01&cursor=${encodeURIComponent(`2027-01-16|NIGHT|${ID}`)}`, 'cursor'], ['?month=2027-01&search=a', 'search'],
    ];
    for (const [path, field] of badQueries) {
      const { error } = (await call('get', path).expect(400)).body;
      expect([path, error.details?.field]).toEqual([path, field]);
      expect(error.message).toMatch(/^[A-Z].*[.]$/);
    }
    expect((await call('delete', `/holiday-work/${ID}?keepDayOff=yes`).expect(400)).body.error.details.field).toBe('keepDayOff');
    await call('delete', '/holiday-work/x').expect(400);
    expect(calls()).toBe(0);
  });

  it('are described', () => {
    const { components } = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    expect(Object.keys(components!.schemas!)).toEqual(expect.arrayContaining(['ExtraAnswerDto', 'ExtraRowDto', 'ExtraTimeDto', 'HolidayWorkDto', 'ExtraResultsAnswerDto', 'ConfirmExtraDto', 'SetHolidayWorkDto']));
  });
});
