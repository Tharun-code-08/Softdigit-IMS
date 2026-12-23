import { type ExecutionContext, type INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import { HrHolidaysController } from './hr-holidays.controller';
import { HrHolidaysService } from './hr-holidays.service';
import { HrSetupController } from './hr-setup.controller';
import { HrShopsController } from './hr-shops.controller';
import { HrShopsService } from './hr-shops.service';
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
const without = (body: object, field: string) => Object.fromEntries(Object.entries(body).filter(([key]) => key !== field));

describe('the addresses of the HR setup over HTTP', () => {
  let app: INestApplication;
  const isEnabled = jest.fn();
  const shops = { list: jest.fn(), save: jest.fn() };
  const shifts = { list: jest.fn(), add: jest.fn(), update: jest.fn(), addVersion: jest.fn(), takeBack: jest.fn() };
  const holidays = { year: jest.fn(), add: jest.fn(), update: jest.fn(), remove: jest.fn() };
  const call = (method: 'get' | 'put' | 'post' | 'patch' | 'delete', path: string, body?: object) => request(app.getHttpServer())[method](`/api/v1/${path}`).send(body);
  const field = async (sent: request.Test) => {
    const { error } = (await sent.expect(400)).body;
    expect(error).toMatchObject({ code: 'BAD_REQUEST', message: expect.stringMatching(/^[A-Z][^.]*\.$/) });
    return error.details.field;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [HrSetupController, HrShopsController, ShiftsController, HrHolidaysController],
      providers: [
        { provide: FeatureFlagsService, useValue: { isEnabled } },
        { provide: HrShopsService, useValue: shops },
        { provide: ShiftsService, useValue: shifts },
        { provide: HrHolidaysService, useValue: holidays },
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
    for (const mock of [shops, shifts, holidays].flatMap((service) => Object.values(service))) mock.mockReset().mockResolvedValue({ ok: true });
  });

  afterAll(() => app.close());

  it('are closed while attendance is off, whatever is sent; only "available" answers', async () => {
    isEnabled.mockResolvedValue(false);
    for (const [method, path] of [['get', 'hr-shops'], ['put', `hr-shops/${ID}`], ['get', 'shifts'], ['post', 'shifts'], ['patch', `shifts/${ID}`], ['post', `shifts/${ID}/versions`], ['delete', `shifts/${ID}/versions/${ID}`], ['get', 'hr-holidays?year=2026'], ['post', 'hr-holidays'], ['patch', `hr-holidays/${ID}`], ['post', `hr-holidays/${ID}/remove`]] as const) {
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
      for (const path of ['hr-shops', 'shifts', 'hr-holidays?year=2026']) await call('get', path).expect(200);
      await call('put', `hr-shops/${ID}`, SHOP).expect(403);
      await call('post', 'shifts', { name: 'Morning', ...TIMES }).expect(403);
      await call('patch', `shifts/${ID}`, { archived: true }).expect(403);
      await call('delete', `shifts/${ID}/versions/${ID}`).expect(403);
      await call('post', 'hr-holidays', HOLIDAY).expect(403);
      await call('post', `hr-holidays/${ID}/remove`, {}).expect(403);
      delete signedIn[kind];
    }
    expect(shops.save).not.toHaveBeenCalled();
    expect(holidays.remove).not.toHaveBeenCalled();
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
