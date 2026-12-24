import { type ExecutionContext, type INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { HrOffice } from '../../common/auth/hr-office.service';
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import { HrHolidaysController } from './hr-holidays.controller';
import { HrHolidaysService } from './hr-holidays.service';
import { HrSetupController } from './hr-setup.controller';
import { HrShopsController } from './hr-shops.controller';
import { HrShopsService } from './hr-shops.service';
import { RosterController } from './roster.controller';
import { RosterService } from './roster.service';
import { ShiftsController } from './shifts.controller';
import { ShiftsService } from './shifts.service';

const ID = '7c0e6d2a-1111-4222-8333-944444444444';
const signedIn: Record<string, unknown> = {};

/** Stands in for sign-in. */
@Injectable()
class SignInGuard {
  canActivate(context: ExecutionContext) {
    context.switchToHttp().getRequest().user = { id: 'u1', companyId: 'c1', role: 'OWNER', ...signedIn };
    return true;
  }
}

const SHOP = { latitude: 13.0827, longitude: 80.2707, radius: 100, outside: 'FLAG', noLocation: 'REFUSE', attendanceFrom: null };
const TIMES = { starts: '09:00', ends: '18:00', restFrom: null, restTo: null, graceMinutes: 0 };
const HOLIDAY = { date: '2027-01-15', name: 'Pongal', kind: 'FESTIVAL', allShops: false, shopIds: [ID] };
const USUAL = { employeeIds: [ID], shiftId: ID, weeklyOffs: [0], from: '2027-01-15' };
const DAYS = { employeeIds: [ID], from: '2027-01-15', to: '2027-01-16', change: 'OFF' };
const WEEK = 'roster?from=2026-12-21&to=2026-12-27';
/** Every address that changes something, with a body that fits. */
const CHANGES = [
  ['put', `hr-shops/${ID}`, SHOP],
  ['post', 'shifts', { name: 'Morning', ...TIMES }], ['patch', `shifts/${ID}`, { archived: true }], ['post', `shifts/${ID}/versions`, { ...TIMES, validFrom: '2027-01-15' }], ['delete', `shifts/${ID}/versions/${ID}`, undefined],
  ['post', 'hr-holidays', HOLIDAY], ['patch', `hr-holidays/${ID}`, HOLIDAY], ['post', `hr-holidays/${ID}/remove`, {}],
  ['post', 'roster/usual', USUAL], ['delete', `roster/usual/${ID}`, undefined], ['post', 'roster/days', DAYS],
] as const;
const without = (body: object, field: string) => Object.fromEntries(Object.entries(body).filter(([key]) => key !== field));

describe('the addresses of the HR setup over HTTP', () => {
  let app: INestApplication;
  const isEnabled = jest.fn();
  const shops = { list: jest.fn(), save: jest.fn() };
  const shifts = { list: jest.fn(), add: jest.fn(), update: jest.fn(), addVersion: jest.fn(), takeBack: jest.fn() };
  const holidays = { year: jest.fn(), add: jest.fn(), update: jest.fn(), remove: jest.fn() };
  const roster = { list: jest.fn(), giveUsual: jest.fn(), takeBack: jest.fn(), changeDays: jest.fn() };
  const call = (method: 'get' | 'put' | 'post' | 'patch' | 'delete', path: string, body?: object) => request(app.getHttpServer())[method](`/api/v1/${path}`).send(body);
  const field = async (sent: request.Test) => {
    const { error } = (await sent.expect(400)).body;
    expect(error).toMatchObject({ code: 'BAD_REQUEST', message: expect.stringMatching(/^[A-Z][^.]*\.$/) });
    return error.details.field;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [HrSetupController, HrShopsController, ShiftsController, HrHolidaysController, RosterController],
      providers: [
        { provide: FeatureFlagsService, useValue: { isEnabled } },
        HrOffice,
        { provide: HrShopsService, useValue: shops },
        { provide: ShiftsService, useValue: shifts },
        { provide: HrHolidaysService, useValue: holidays },
        { provide: RosterService, useValue: roster },
        { provide: APP_GUARD, useClass: SignInGuard },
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
    for (const mock of [shops, shifts, holidays, roster].flatMap((service) => Object.values(service))) mock.mockReset().mockResolvedValue({ ok: true });
  });

  afterAll(() => app.close());

  it('are closed while attendance is off, whatever is sent; only "available" answers', async () => {
    isEnabled.mockResolvedValue(false);
    for (const [method, path] of [['get', 'hr-shops'], ['put', `hr-shops/${ID}`], ['get', 'shifts'], ['post', 'shifts'], ['patch', `shifts/${ID}`], ['post', `shifts/${ID}/versions`], ['delete', `shifts/${ID}/versions/${ID}`], ['get', 'hr-holidays?year=2026'], ['post', 'hr-holidays'], ['patch', `hr-holidays/${ID}`], ['post', `hr-holidays/${ID}/remove`], ['get', WEEK], ['post', 'roster/usual'], ['delete', `roster/usual/${ID}`], ['post', 'roster/days']] as const) {
      const res = await call(method, path, method === 'get' ? undefined : {}).expect(403);
      expect(res.body.error).toMatchObject({ code: 'FORBIDDEN', message: 'Attendance is not switched on for your company yet.' });
    }
    expect((await call('get', 'hr-setup/available').expect(200)).body).toEqual({ available: false });
    isEnabled.mockResolvedValue(true);
    expect((await call('get', 'hr-setup/available').expect(200)).body).toEqual({ available: true });
  });

  it("read the company's own switch inside the company", async () => {
    let seen: unknown;
    isEnabled.mockImplementation(async () => { seen = TenantContext.get(); return true; });
    await call('get', 'shifts').expect(200);
    expect(isEnabled).toHaveBeenCalledWith('c1', 'hr-attendance');
    expect(seen).toMatchObject({ companyId: 'c1', systemAccess: false });
  });

  // Only what HrAttendanceGuard does. The guards for API keys and support access come before it and are stricter.
  it('are not changed with an API key or through support access, while this module lets both read', async () => {
    for (const kind of ['apiKeyId', 'supportSessionId']) {
      signedIn[kind] = 'x';
      for (const path of ['hr-shops', 'shifts', 'hr-holidays?year=2026', WEEK]) await call('get', path).expect(200);
      await call('put', `hr-shops/${ID}`, SHOP).expect(403);
      await call('post', 'shifts', { name: 'Morning', ...TIMES }).expect(403);
      await call('patch', `shifts/${ID}`, { archived: true }).expect(403);
      await call('delete', `shifts/${ID}/versions/${ID}`).expect(403);
      await call('post', 'hr-holidays', HOLIDAY).expect(403);
      await call('post', `hr-holidays/${ID}/remove`, {}).expect(403);
      await call('post', 'roster/usual', USUAL).expect(403);
      await call('delete', `roster/usual/${ID}`).expect(403);
      await call('post', 'roster/days', DAYS).expect(403);
      delete signedIn[kind];
    }
    expect(shops.save).not.toHaveBeenCalled();
    expect(holidays.remove).not.toHaveBeenCalled();
    expect(roster.changeDays).not.toHaveBeenCalled();
  });

  it('are changed only by the Owner and HR in a company with an HR role, and read as before', async () => {
    const answers = async () => {
      const all: string[] = [];
      for (const [method, path, body] of CHANGES) {
        const { status, body: answer } = await call(method, path, body);
        all.push(status < 300 ? 'done' : `${status} ${answer.error.code} ${answer.error.message}`);
      }
      return new Set(all);
    };
    signedIn.role = 'ADMIN';
    expect(await answers()).toEqual(new Set(['403 PEOPLE_READ_ONLY Only the Owner and HR can change this.']));
    for (const service of [shops, shifts, holidays, roster]) for (const [name, mock] of Object.entries(service)) if (!['list', 'year'].includes(name)) expect(mock).not.toHaveBeenCalled();
    for (const path of ['hr-shops', 'shifts', 'hr-holidays?year=2026', WEEK]) await call('get', path).expect(200);
    signedIn.isHr = true;
    expect(await answers()).toEqual(new Set(['done']));
    // Without an HR role it stays as it was.
    delete signedIn.isHr;
    isEnabled.mockImplementation(async (_company: string, feature: string) => feature === 'hr-attendance');
    expect(await answers()).toEqual(new Set(['done']));
    expect(isEnabled).toHaveBeenCalledWith('c1', 'hr-office');
  });

  it('take a whole shop, and name the field that is wrong or missing', async () => {
    await call('put', `hr-shops/${ID}`, SHOP).expect(200);
    expect(shops.save).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c1' }), ID, SHOP);
    await call('put', `hr-shops/${ID}`, { ...SHOP, latitude: null, longitude: null, attendanceFrom: '2027-01-01' }).expect(200);
    for (const key of Object.keys(SHOP)) expect(await field(call('put', `hr-shops/${ID}`, without(SHOP, key)))).toBe(key);
    for (const [key, value] of [['latitude', 90.1], ['latitude', ''], ['latitude', '13.1'], ['longitude', -180.1], ['radius', 49], ['radius', 1001], ['radius', 100.5], ['radius', null], ['outside', 'WARN'], ['noLocation', null], ['attendanceFrom', '2027-02-30'], ['attendanceFrom', ''], ['name', 'Other shop']] as const) {
      expect(await field(call('put', `hr-shops/${ID}`, { ...SHOP, [key]: value }))).toBe(key);
    }
    await call('put', 'hr-shops/not-an-id', SHOP).expect(400);
  });

  it('take a shift, its changes and its times, and name the field that is wrong', async () => {
    await call('post', 'shifts', { name: '  Early   morning ', ...TIMES }).expect(201);
    expect(shifts.add).toHaveBeenCalledWith(expect.anything(), { name: 'Early morning', ...TIMES });
    for (const key of ['name', ...Object.keys(TIMES)]) expect(await field(call('post', 'shifts', without({ name: 'Morning', ...TIMES }, key)))).toBe(key);
    for (const [key, value] of [['name', '   '], ['name', 7], ['name', 'x'.repeat(61)], ['starts', '9:00'], ['ends', '24:00'], ['restFrom', '12:60'], ['graceMinutes', -1], ['graceMinutes', 121], ['graceMinutes', '5']] as const) {
      expect(await field(call('post', 'shifts', { name: 'Morning', ...TIMES, [key]: value }))).toBe(key);
    }
    await call('patch', `shifts/${ID}`, {}).expect(200);
    await call('patch', `shifts/${ID}`, { archived: true }).expect(200);
    for (const [key, value] of [['name', null], ['name', ''], ['archived', null], ['archived', 'false']] as const) expect(await field(call('patch', `shifts/${ID}`, { [key]: value }))).toBe(key);
    await call('post', `shifts/${ID}/versions`, { ...TIMES, validFrom: '2027-01-05' }).expect(201);
    for (const value of [undefined, null, '5 January', '2027-13-01']) expect(await field(call('post', `shifts/${ID}/versions`, { ...TIMES, validFrom: value }))).toBe('validFrom');
  });

  it('take a holiday, with a reason or without, and name the field that is wrong', async () => {
    await call('post', 'hr-holidays', HOLIDAY).expect(201);
    expect(holidays.add).toHaveBeenCalledWith(expect.anything(), HOLIDAY);
    await call('patch', `hr-holidays/${ID}`, { ...HOLIDAY, allShops: true, shopIds: [], reason: ' Asked for by  the shop ' }).expect(200);
    expect(holidays.update).toHaveBeenCalledWith(expect.anything(), ID, expect.objectContaining({ allShops: true, reason: 'Asked for by the shop' }));
    for (const key of Object.keys(HOLIDAY)) expect(await field(call('patch', `hr-holidays/${ID}`, without(HOLIDAY, key)))).toBe(key);
    for (const [key, value] of [['date', '15-01-2027'], ['name', ' '], ['name', 'x'.repeat(101)], ['kind', 'LOCAL'], ['allShops', 'false'], ['shopIds', ID], ['shopIds', ['x']], ['shopIds', [ID, ID]], ['reason', 'x'.repeat(501)], ['reason', 5]] as const) {
      expect(await field(call('post', 'hr-holidays', { ...HOLIDAY, [key]: value }))).toBe(key);
    }
    await call('post', `hr-holidays/${ID}/remove`).expect(200);
    await call('post', `hr-holidays/${ID}/remove`, { reason: 'Typed twice' }).expect(200);
    expect(holidays.remove).toHaveBeenLastCalledWith(expect.anything(), ID, 'Typed twice');
    await call('get', 'hr-holidays').expect(400);
    await call('get', 'hr-holidays?year=2026').expect(200);
    expect(holidays.year).toHaveBeenCalledWith(expect.anything(), 2026);
  });

  it('read the roster of some days, and name what is wrong in the address', async () => {
    await call('get', `${WEEK}&shopId=none&search= asha  rao &cursor=${ID}&take=50`).expect(200);
    expect(roster.list).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c1' }), { from: '2026-12-21', to: '2026-12-27', shopId: 'none', search: 'asha rao', cursor: ID, take: 50 });
    await call('get', `${WEEK}&shopId=${ID}`).expect(200);
    expect(await field(call('get', 'roster?to=2026-12-27'))).toBe('from');
    expect(await field(call('get', 'roster?from=2026-12-21&to=27'))).toBe('to');
    for (const [key, value] of [['shopId', 'all'], ['shopId', ''], ['cursor', '1'], ['take', '0'], ['take', '101'], ['take', 'ten'], ['take', ''], ['search', 'x'.repeat(101)], ['days', '7']]) {
      expect(await field(call('get', `${WEEK}&${key}=${value}`))).toBe(key);
    }
  });

  it('take a usual shift and changed days, and name the field that is wrong or missing', async () => {
    await call('post', 'roster/usual', { ...USUAL, reason: ' Asked  for it ' }).expect(201);
    expect(roster.giveUsual).toHaveBeenCalledWith(expect.anything(), { ...USUAL, reason: 'Asked for it' });
    await call('post', 'roster/usual', { ...USUAL, weeklyOffs: [] }).expect(201);
    for (const key of Object.keys(USUAL)) expect(await field(call('post', 'roster/usual', without(USUAL, key)))).toBe(key);
    const many = Array.from({ length: 201 }, (_, n) => ID.replace(/.{3}$/, String(n).padStart(3, '0')));
    await call('post', 'roster/usual', { ...USUAL, employeeIds: many.slice(1) }).expect(201);
    for (const [key, value] of [['employeeIds', []], ['employeeIds', ID], ['employeeIds', ['x']], ['employeeIds', [ID, ID]], ['employeeIds', many], ['shiftId', 'x'], ['weeklyOffs', 0], ['weeklyOffs', [7]], ['weeklyOffs', [-1]], ['weeklyOffs', ['0']], ['weeklyOffs', [1.5]], ['weeklyOffs', [1, 1]], ['weeklyOffs', [0, 1, 2, 3]], ['from', '2027-02-30'], ['reason', 'x'.repeat(501)]] as const) {
      expect(await field(call('post', 'roster/usual', { ...USUAL, [key]: value }))).toBe(key);
    }

    await call('post', 'roster/days', DAYS).expect(201);
    await call('post', 'roster/days', { ...DAYS, change: 'SHIFT', shiftId: ID }).expect(201);
    for (const key of Object.keys(DAYS)) expect(await field(call('post', 'roster/days', without(DAYS, key)))).toBe(key);
    for (const [key, value] of [['to', '16'], ['change', 'HOLIDAY'], ['shiftId', 'x']] as const) expect(await field(call('post', 'roster/days', { ...DAYS, [key]: value }))).toBe(key);
    await call('delete', `roster/usual/${ID}`).expect(200);
    await call('delete', 'roster/usual/x').expect(400);
  });

  it('declare what they take and answer, field by field', () => {
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const schemas = document.components!.schemas as Record<string, { properties: Record<string, object>; required?: string[] }>;
    const fields = (name: string) => Object.keys(schemas[name].properties).sort();
    const put = document.paths['/api/v1/hr-shops/{shopId}'].put!;
    expect(put.requestBody).toMatchObject({ content: { 'application/json': { schema: { $ref: '#/components/schemas/SaveHrShopDto' } } } });
    expect(put.responses['200']).toMatchObject({ content: { 'application/json': { schema: { $ref: '#/components/schemas/HrShopAnswerDto' } } } });
    expect(fields('HrShopDto')).toEqual(['attendanceFrom', 'id', 'latitude', 'longitude', 'name', 'noLocation', 'outside', 'radius']);
    expect(fields('ShiftDto')).toEqual(['archived', 'id', 'name', 'versions']);
    expect(fields('ShiftVersionDto')).toEqual(['ends', 'graceMinutes', 'id', 'overnight', 'restFrom', 'restTo', 'starts', 'state', 'validFrom', 'warnings', 'workMinutes']);
    expect(fields('HrHolidayDto')).toEqual(['allShops', 'date', 'id', 'kind', 'name', 'past', 'shops']);
    expect(fields('HrHolidayYearDto')).toEqual(['allowed', 'holidays', 'shops', 'year']);
    expect(schemas.SaveHrHolidayDto.required).not.toContain('reason');
    const list = document.paths['/api/v1/roster'].get!;
    expect(list.parameters).toEqual(['from', 'to', 'shopId', 'search', 'cursor', 'take'].map((name) => expect.objectContaining({ name, in: 'query', required: ['from', 'to'].includes(name) })));
    expect(fields('RosterAnswerDto')).toEqual(['data', 'meta', 'success']);
    expect(fields('RosterRowDto')).toEqual(['coming', 'days', 'designation', 'employeeCode', 'employeeId', 'name', 'shop', 'usual']);
    expect(fields('RosterDayDto')).toEqual(['changed', 'date', 'holiday', 'kind', 'shift']);
    expect(fields('RosterUsualShiftDto')).toEqual(['from', 'id', 'shift', 'weeklyOffs']);
    expect(fields('RosterShiftDto')).toEqual(['ends', 'id', 'name', 'starts']);
    expect(fields('RosterSavedDto')).toEqual(['left', 'people']);
    expect(schemas.ChangeRosterDaysDto.required).toEqual(expect.not.arrayContaining(['reason', 'shiftId']));
    // Every answer and every body of these addresses is declared.
    for (const [path, methods] of Object.entries(document.paths)) {
      for (const [method, operation] of Object.entries(methods as Record<string, { requestBody?: object; responses: Record<string, object> }>)) {
        const ok = operation.responses['200'] ?? operation.responses['201'];
        expect({ path, method, ok: JSON.stringify(ok) }).toEqual({ path, method, ok: expect.stringContaining('AnswerDto') });
        if (['put', 'post', 'patch'].includes(method)) expect(JSON.stringify(operation.requestBody)).toMatch(/schemas\/\w+Dto/);
      }
    }
  });
});
