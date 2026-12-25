import { type ExecutionContext, type INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { RoleName } from '@prisma/client';
import request = require('supertest');
import { HrOffice } from '../../common/auth/hr-office.service';
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { HrLeaveController } from './hr-leave.controller';
import { LeaveBalancesController } from './leave-balances.controller';
import { LeaveBalancesService } from './leave-balances.service';
import { LeaveCalendarService } from './leave-calendar.service';
import { LeaveListService } from './leave-list.service';
import { LeaveOpeningController } from './leave-opening.controller';
import { LeaveOpeningService } from './leave-opening.service';
import { LeaveRequestsController } from './leave-requests.controller';
import { LeaveRequestsService } from './leave-requests.service';
import { LeaveTypesController } from './leave-types.controller';
import { LeaveTypesService } from './leave-types.service';

const ID = '7c0e6d2a-1111-4222-8333-9444444444ab';
const OTHER = '7c0e6d2a-1111-4222-8333-9555555555cd';
const signedIn: Record<string, unknown> = {};

/** Stands in for sign-in. */
@Injectable()
class SignInGuard {
  canActivate(context: ExecutionContext) {
    context.switchToHttp().getRequest().user = { id: 'u1', companyId: 'c1', role: RoleName.OWNER, permissions: ['employee:read', 'employee:write'], ...signedIn };
    return true;
  }
}

const RULES = { credit: 'YEARLY', days: 12, afterMonths: 0, joining: 'ALL', carryOver: null, halfDays: true, forWhom: ['INTERN'], onlyHr: false, validFrom: '2027-01-01' };
const TYPE = { ...RULES, key: ID, kind: 'OTHER', name: 'Marriage leave', shortName: 'Marriage' };
const LINE = { key: ID, typeId: OTHER, days: -0.5, day: '2027-01-15', reason: 'Agreed' };
const OPENING = { days: [{ typeId: ID, days: 7.5, was: null }, { typeId: OTHER, days: 0, was: 3.25 }] };
const DATES = { from: '2027-01-15', to: '2027-01-18', part: 'WHOLE', reason: 'Family wedding', preview: false };
const LEAVE = { ...DATES, key: ID, employeeIds: [ID, OTHER], typeId: OTHER };
const CANCEL = { version: 2, reason: 'The trip is off' };
const SAVE = { checked: 'a'.repeat(64), key: ID };

/** What the addresses let through, and who may call them. What they do: test/hr-leave-days.e2e-spec.ts. */
describe('the addresses of leave over HTTP', () => {
  let app: INestApplication;
  const isEnabled = jest.fn();
  const types = { list: jest.fn(), add: jest.fn(), update: jest.fn(), setRules: jest.fn(), takeBack: jest.fn() };
  const balances = { list: jest.fn(), ofPerson: jest.fn(), addDays: jest.fn() };
  const opening = { template: jest.fn(), check: jest.fn(), save: jest.fn(), set: jest.fn() };
  const leave = { record: jest.fn(), change: jest.fn(), takeOut: jest.fn(), cancel: jest.fn() };
  const lists = { list: jest.fn(), one: jest.fn() };
  const calendar = { month: jest.fn(), away: jest.fn() };
  const mocks = [types, balances, opening, leave, lists, calendar].flatMap((service) => Object.values(service) as jest.Mock[]);
  const rules = [{ key: 'LEAVE_FROM', value: '2027-04-01', validFrom: new Date('2026-12-01') }, { key: 'LEAVE_YEAR_START', value: 4, validFrom: new Date('2026-12-01') }];
  const prisma = { hrCompanyRule: { findMany: async () => rules }, tenantRegionalSettings: { findUnique: async () => null } };
  const caller = expect.objectContaining({ id: 'u1' });

  type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
  const call = (method: Method, path: string, body?: unknown) => request(app.getHttpServer())[method](`/api/v1/hr-leave${path}`).send(body as object);
  const upload = (what: 'check' | 'save', fields: object = {}) => {
    const sent = request(app.getHttpServer()).post(`/api/v1/hr-leave/opening/${what}`).attach('file', Buffer.from('x'), 'opening.xlsx');
    for (const [field, value] of Object.entries(fields)) sent.field(field, value);
    return sent;
  };
  const READS: [string, () => request.Test][] = [
    ['types', () => call('get', '/types')], ['balances', () => call('get', '/balances')], ['person', () => call('get', `/balances/${ID}`)], ['template', () => call('get', '/opening/template')],
    ['requests', () => call('get', '/requests')], ['request', () => call('get', `/requests/${ID}`)], ['month', () => call('get', '/calendar?month=2027-01')], ['away', () => call('get', '/away?date=2027-01-15')],
  ];
  const WRITES: [string, () => request.Test][] = [
    ['add', () => call('post', '/types', TYPE)], ['update', () => call('patch', `/types/${ID}`, { archived: true })], ['setRules', () => call('post', `/types/${ID}/versions`, RULES)],
    ['takeBack', () => call('delete', `/types/${ID}/versions/${OTHER}`)], ['addDays', () => call('post', `/balances/${ID}/lines`, LINE)], ['set', () => call('put', `/opening/${ID}`, OPENING)],
    ['check', () => upload('check')], ['save', () => upload('save', SAVE)],
    ['record', () => call('post', '/requests', LEAVE)], ['change', () => call('post', `/requests/${ID}/change`, { ...DATES, version: 2 })],
    ['takeOut', () => call('post', `/requests/${ID}/take-out`, { ...CANCEL, dates: ['2027-01-16'] })], ['cancel', () => call('post', `/requests/${ID}/cancel`, CANCEL)],
  ];
  /** The status and the code of every address. */
  const everything = async (of = [...READS, ...WRITES]) => {
    const answers: string[] = [];
    for (const [name, sent] of of) { const { status, body } = await sent(); answers.push([name, status, body.error?.code].filter(Boolean).join(' ')); }
    return answers;
  };
  const all = (answer: string, of = [...READS, ...WRITES]) => of.map(([name]) => `${name} ${answer}`);
  const field = async (sent: request.Test) => {
    const { error } = (await sent.expect(400)).body;
    expect(error).toMatchObject({ code: 'BAD_REQUEST', message: expect.stringMatching(/^[A-Z][^.]*(\.5)?[^.]*\.$/) });
    return error.details.field;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [HrLeaveController, LeaveTypesController, LeaveBalancesController, LeaveOpeningController, LeaveRequestsController],
      providers: [
        HrOffice,
        { provide: FeatureFlagsService, useValue: { isEnabled } },
        { provide: PrismaService, useValue: prisma },
        { provide: LeaveTypesService, useValue: types },
        { provide: LeaveBalancesService, useValue: balances },
        { provide: LeaveOpeningService, useValue: opening },
        { provide: LeaveRequestsService, useValue: leave },
        { provide: LeaveListService, useValue: lists },
        { provide: LeaveCalendarService, useValue: calendar },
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
    opening.template.mockResolvedValue({ day: '2027-04-01', file: Buffer.from('the file') });
  });
  afterAll(() => app.close());

  describe('who may call them', () => {
    const nothingWasCalled = () => expect(mocks.filter((mock) => mock.mock.calls.length)).toEqual([]);

    it('needs the right to change people, also for reading', async () => {
      signedIn.permissions = ['employee:read', 'payroll:manage'];
      signedIn.role = RoleName.ACCOUNTANT;
      expect(await everything()).toEqual(all('403 FORBIDDEN'));
      await call('get', '/available').expect(403);
      nothingWasCalled();
    });

    it('is closed while leave is off, but for the question whether it is on', async () => {
      isEnabled.mockImplementation(async (_: string, feature: string) => feature !== 'hr-leave');
      expect(await everything()).toEqual(all('403 NOT_SWITCHED_ON'));
      nothingWasCalled();
      expect((await call('get', '/available').expect(200)).body).toEqual({ available: false, from: null, yearStart: 1 });
      isEnabled.mockResolvedValue(true);
      expect((await call('get', '/available').expect(200)).body).toEqual({ available: true, from: '2027-04-01', yearStart: 4 });
    });

    it.each([
      [{ role: RoleName.OWNER }, true], [{ role: RoleName.ADMIN, isHr: true }, true], [{ role: RoleName.STAFF, isHr: true }, true], [{ role: RoleName.ADMIN }, false], [{ role: RoleName.ADMIN, seesPay: true }, false],
    ])('with an HR role in the company %j: %s', async (who, mayCall) => {
      Object.assign(signedIn, who);
      const answers = await everything();
      if (mayCall) expect(answers.filter((answer) => !/ 20[01]$/.test(answer))).toEqual([]);
      else {
        expect(answers).toEqual(all('403 PEOPLE_READ_ONLY'));
        nothingWasCalled();
      }
    });

    it('without an HR role in the company the right is enough', async () => {
      isEnabled.mockImplementation(async (_: string, feature: string) => feature !== 'hr-office');
      signedIn.role = RoleName.ADMIN;
      expect((await everything()).filter((answer) => !/ 20[01]$/.test(answer))).toEqual([]);
    });

    it.each(['apiKeyId', 'supportSessionId'])('reads and changes nothing with %s', async (kind) => {
      signedIn[kind] = 'x';
      expect(await everything(READS)).toEqual(all('200', READS));
      expect(await everything(WRITES)).toEqual(all('403 FORBIDDEN', WRITES));
      expect(mocks.reduce((sum, mock) => sum + mock.mock.calls.length, 0)).toBe(READS.length);
    });
  });

  it('what is sent goes on tidied, and ids as the database writes them', async () => {
    await call('post', '/types', { ...TYPE, key: ID.toUpperCase(), name: ' Marriage\u200b   leave ' }).expect(201);
    expect(types.add).toHaveBeenLastCalledWith(caller, TYPE);
    await call('patch', `/types/${ID.toUpperCase()}`, { version: 3 }).expect(200);
    expect(types.update).toHaveBeenLastCalledWith(caller, ID, { version: 3 });
    await call('post', `/types/${ID}/versions`, { ...RULES, version: 2 }).expect(201);
    expect(types.setRules).toHaveBeenLastCalledWith(caller, ID, { ...RULES, version: 2 });
    await call('delete', `/types/${ID}/versions/${OTHER.toUpperCase()}?version=4`).expect(200);
    expect(types.takeBack).toHaveBeenLastCalledWith(caller, ID, OTHER, 4);
    await call('get', `/balances?shopId=none&search=%20as%20&cursor=${ID}&take=5`).expect(200);
    expect(balances.list).toHaveBeenLastCalledWith(caller, { shopId: 'none', search: 'as', cursor: ID, take: 5 });
    await call('get', `/balances/${ID.toUpperCase()}?year=2027`).expect(200);
    expect(balances.ofPerson).toHaveBeenLastCalledWith(caller, ID, 2027);
    await call('post', `/balances/${ID}/lines`, { ...LINE, typeId: OTHER.toUpperCase(), giveBy: '2027-03-31' }).expect(201);
    expect(balances.addDays).toHaveBeenLastCalledWith(caller, ID, { ...LINE, giveBy: '2027-03-31' });
    await call('put', `/opening/${ID}`, { days: [{ ...OPENING.days[0], typeId: ID.toUpperCase() }] }).expect(200);
    expect(opening.set).toHaveBeenLastCalledWith(caller, ID, { days: [OPENING.days[0]] });
    await upload('save', SAVE).expect(200);
    expect(opening.save).toHaveBeenLastCalledWith(caller, expect.objectContaining({ originalname: 'opening.xlsx' }), SAVE);
  });

  it('leave goes on tidied, and its preview needs neither a reason nor a key', async () => {
    await call('post', '/requests', { ...LEAVE, employeeIds: [ID.toUpperCase()], typeId: OTHER.toUpperCase(), reason: ' Family   wedding ' }).expect(201);
    expect(leave.record).toHaveBeenLastCalledWith(caller, { ...LEAVE, employeeIds: [ID] });
    const { key: _, reason: _why, ...preview } = { ...LEAVE, preview: true };
    await call('post', '/requests', preview).expect(201);
    expect(leave.record).toHaveBeenLastCalledWith(caller, preview);
    await call('post', `/requests/${ID.toUpperCase()}/change`, { ...DATES, version: 2 }).expect(201);
    expect(leave.change).toHaveBeenLastCalledWith(caller, ID, { ...DATES, version: 2 });
    await call('get', `/requests?status=APPROVED&typeId=${ID}&shopId=none&from=2027-01-01&search=%20as%20&take=5`).expect(200);
    expect(lists.list).toHaveBeenLastCalledWith(caller, { status: 'APPROVED', typeId: ID, shopId: 'none', from: '2027-01-01', search: 'as', take: 5 });
    expect((await call('get', '/away?date=2027-01-15').expect(200)).headers['cache-control']).toBe('no-store');
  });

  it('the template has the first day of leave in its name, and no program keeps it', async () => {
    const { headers } = await call('get', '/opening/template').expect(200);
    expect(headers).toMatchObject({ 'content-disposition': 'attachment; filename="opening-balances-2027-04-01.xlsx"', 'cache-control': 'no-store' });
  });

  describe('name the field that is wrong or missing', () => {
    const without = (body: object, name: string) => Object.fromEntries(Object.entries(body).filter(([key]) => key !== name));
    const RULES_WRONG: [string, unknown][] = [
      ['credit', 'WEEKLY'], ['days', '12'], ['days', null], ['afterMonths', 13], ['afterMonths', 1.5], ['joining', null], ['carryOver', -1], ['carryOver', 366], ['carryOver', '45'], ['halfDays', 'true'],
      ['forWhom', 'INTERN'], ['forWhom', ['BOSS']], ['forWhom', ['INTERN', 'INTERN']], ['forWhom', null], ['onlyHr', 0], ['validFrom', '2027-02-30'], ['validFrom', null], ['since', 1],
    ];

    it('of a new type and of its rules', async () => {
      const wrong: [string, unknown][] = [...RULES_WRONG, ['key', 'x'], ['kind', 'PARENTAL'], ['name', '\u200b '], ['name', 'x'.repeat(61)], ['name', 5], ['shortName', ''], ['shortName', 'x'.repeat(21)], ['archived', false]];
      for (const [name, value] of wrong) expect(await field(call('post', '/types', { ...TYPE, [name]: value }))).toBe(name);
      for (const name of Object.keys(TYPE)) expect(await field(call('post', '/types', without(TYPE, name)))).toBe(name);
      for (const [name, value] of [...RULES_WRONG, ['version', '1'], ['version', 0], ['version', null], ['kind', 'OTHER']] as [string, unknown][]) expect(await field(call('post', `/types/${ID}/versions`, { ...RULES, [name]: value }))).toBe(name);
      expect(types.add).not.toHaveBeenCalled();
    });

    it('of a change', async () => {
      for (const [name, value] of [['name', null], ['name', ' '], ['shortName', null], ['archived', 'true'], ['archived', null], ['version', 1.5], ['kind', 'SICK']]) expect(await field(call('patch', `/types/${ID}`, { [name as string]: value }))).toBe(name);
      expect(await field(call('delete', `/types/${ID}/versions/${OTHER}?version=one`))).toBe('version');
    });

    it('of the list and of a year', async () => {
      for (const [name, value] of [['shopId', 'all'], ['cursor', 'x'], ['take', '0'], ['take', '101'], ['take', 'many'], ['search', 'x'.repeat(101)], ['page', '2']]) expect(await field(call('get', `/balances?${name}=${value}`))).toBe(name);
      for (const year of ['x', '2027.5']) expect(await field(call('get', `/balances/${ID}?year=${year}`))).toBe('year');
    });

    it('of days by hand', async () => {
      const wrong: [string, unknown][] = [
        ['key', 'x'], ['key', null], ['typeId', 'casual'], ['days', 0], ['days', '1'], ['days', 365.5], ['days', -366], ['days', 0.125], ['days', 1e-7], ['days', null], ['day', '15/01/2027'], ['day', '1027-01-15'],
        ['giveBy', null], ['giveBy', '2027-13-01'], ['giveBy', '9027-01-01'], ['reason', '  '], ['reason', 'x'.repeat(501)], ['reason', null], ['kind', 'CREDIT'],
      ];
      for (const [name, value] of wrong) expect(await field(call('post', `/balances/${ID}/lines`, { ...LINE, [name]: value }))).toBe(name);
      for (const name of Object.keys(LINE)) expect(await field(call('post', `/balances/${ID}/lines`, without(LINE, name)))).toBe(name);
    });

    it('of an opening balance; a number that cannot be is refused where its type is known', async () => {
      const [first] = OPENING.days;
      for (const days of [undefined, null, [], {}, 'x', [null], [[]], [5], [first, { ...first, typeId: ID.toUpperCase(), days: 1 }]]) expect(await field(call('put', `/opening/${ID}`, { days }))).toBe('days');
      for (const [name, value] of [['typeId', 'x'], ['was', 'none'], ['was', undefined], ['by', 'me']]) expect(await field(call('put', `/opening/${ID}`, { days: [{ ...first, [name as string]: value }] }))).toBe(name);
      await call('put', `/opening/${ID}`, { days: [{ ...first, days: 'many' }] }).expect(200);
      expect(await field(upload('save', { ...SAVE, checked: 'x' }))).toBe('checked');
      expect(await field(upload('save', { ...SAVE, key: 'x' }))).toBe('key');
    });

    it('of a leave', async () => {
      const dates: [string, unknown][] = [['from', '2027-02-30'], ['to', null], ['part', 'HALF'], ['preview', 'true'], ['preview', null], ['reason', ' '], ['reason', 'x'.repeat(501)], ['days', 3]];
      const wrong: [string, unknown][] = [...dates, ['key', 'x'], ['typeId', 'casual'], ['employeeIds', []], ['employeeIds', 'x'], ['employeeIds', [ID, ID.toUpperCase()]], ['employeeIds', ['x']], ['employeeIds', Array(201).fill(ID)]];
      for (const [name, value] of wrong) expect(await field(call('post', '/requests', { ...LEAVE, [name]: value }))).toBe(name);
      for (const name of Object.keys(LEAVE)) expect(await field(call('post', '/requests', without(LEAVE, name)))).toBe(name);
      for (const [name, value] of [...dates, ['version', 0], ['typeId', ID]] as [string, unknown][]) expect(await field(call('post', `/requests/${ID}/change`, { ...DATES, version: 2, [name]: value }))).toBe(name);
      for (const [name, value] of [['version', '2'], ['reason', '']]) expect(await field(call('post', `/requests/${ID}/cancel`, { ...CANCEL, [name as string]: value }))).toBe(name);
      for (const days of [undefined, [], 'x', ['2027-02-30'], ['2027-01-16', '2027-01-16']]) expect(await field(call('post', `/requests/${ID}/take-out`, { ...CANCEL, dates: days }))).toBe('dates');
      expect(leave.record).not.toHaveBeenCalled();
    });

    it('of the leave that is looked for', async () => {
      for (const [name, value] of [['status', 'REJECTED'], ['typeId', 'x'], ['employeeId', 'x'], ['shopId', 'all'], ['from', 'x'], ['to', '2027-13-01'], ['take', '101'], ['cursor', 'x'], ['page', '2']]) expect(await field(call('get', `/requests?${name}=${value}`))).toBe(name);
      for (const [name, value] of [['month', '2027-13'], ['shopId', 'all'], ['cursor', 'x']]) expect(await field(call('get', `/calendar?${new URLSearchParams({ month: '2027-01', [name]: value })}`))).toBe(name);
      for (const [name, value] of [['date', '2027-02-30'], ['shopId', 'all']]) expect(await field(call('get', `/away?${new URLSearchParams({ date: '2027-01-15', [name]: value })}`))).toBe(name);
    });

    it('and take no id that is none', async () => {
      for (const sent of [call('patch', '/types/x', {}), call('post', '/types/x/versions', RULES), call('delete', `/types/${ID}/versions/x`), call('get', '/balances/x'), call('post', '/balances/x/lines', LINE), call('put', '/opening/x', OPENING), call('get', '/requests/x'), call('post', '/requests/x/cancel', CANCEL)]) await sent.expect(400);
      expect(mocks.filter((mock) => mock.mock.calls.length)).toEqual([]);
    });
  });

  it('declare what they answer, field by field', () => {
    const { schemas } = SwaggerModule.createDocument(app, new DocumentBuilder().build()).components!;
    const fields = (name: string) => Object.keys((schemas![name] as { properties: object }).properties).sort();
    expect(fields('LeaveAvailableDto')).toEqual(['available', 'from', 'yearStart']);
    expect(fields('LeaveTypeDto')).toEqual(['archived', 'id', 'kind', 'least', 'name', 'people', 'shortName', 'version', 'versions']);
    expect(fields('BalanceDto')).toEqual(['ask', 'comingLeave', 'creditedThisYear', 'fromLastYear', 'halfDays', 'kind', 'left', 'name', 'shortName', 'takenThisYear', 'typeId']);
    const row = ['balances', 'designation', 'employeeCode', 'employeeId', 'lateDays', 'name', 'noJoiningDay', 'shop'];
    expect(fields('BalanceRowDto')).toEqual(row);
    expect(fields('PersonLeaveDto')).toEqual([...row, 'canChange', 'lines', 'misplaced', 'opening', 'year', 'years'].sort());
    expect(fields('LeaveLineDto')).toEqual(['after', 'at', 'by', 'day', 'days', 'giveBy', 'id', 'kind', 'reason', 'requestId', 'type']);
    expect(fields('CheckedOpeningDto')).toEqual(['checked', 'errors', 'people', 'rows', 'warnings']);
    expect(fields('SavedOpeningDto')).toEqual(['changed', 'people']);
    const leaveRow = ['askedAt', 'by', 'days', 'designation', 'employeeCode', 'employeeId', 'from', 'id', 'name', 'part', 'reason', 'shop', 'status', 'to', 'type', 'unpaidDays'];
    expect(fields('LeaveRowDto')).toEqual(leaveRow);
    expect(fields('LeaveDetailDto')).toEqual([...leaveRow, 'away', 'canChange', 'firstOpenDay', 'halves', 'left', 'notCounted', 'past', 'steps', 'takenOut', 'version'].sort());
    expect(fields('LeaveResultDto')).toEqual(['code', 'count', 'details', 'employeeId', 'name', 'ok', 'problem', 'requestId']);
    expect(fields('LeaveCountDto')).toEqual(['balance', 'days', 'nextYear', 'notCounted', 'unpaidDays']);
    // Never on which leave.
    expect(fields('AwayPersonDto')).toEqual(['designation', 'employeeCode', 'employeeId', 'name', 'part', 'why']);
  });
});
