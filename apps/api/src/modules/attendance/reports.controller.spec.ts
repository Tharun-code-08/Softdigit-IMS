import { type ExecutionContext, type INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { HrOffice } from '../../common/auth/hr-office.service';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { AttendanceReportsController } from './reports.controller';
import { AttendanceReportsService } from './reports.service';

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

const PERIOD = { from: '2026-12-01', to: '2026-12-24' };
const FILE = { ...PERIOD, format: 'csv' };

describe('the attendance reports over HTTP', () => {
  let app: INestApplication;
  const isEnabled = jest.fn();
  const reports = { people: jest.fn(), days: jest.fn(), file: jest.fn() };
  const caller = expect.objectContaining({ id: 'u1' });
  const read = (report: string, query: object = PERIOD) => request(app.getHttpServer()).get(`/api/v1/attendance/reports/${report}`).query(query);
  const download = (report: string, body: object = FILE) => request(app.getHttpServer()).post(`/api/v1/attendance/reports/${report}/file`).send(body);
  const everything = async () => [...(await Promise.all(['attendance', 'late', 'absent'].map((report) => read(report)))), await download('late')].map(({ status }) => status);
  const calls = () => Object.values(reports).reduce((sum, mock) => sum + mock.mock.calls.length, 0);

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AttendanceReportsController],
      providers: [
        { provide: FeatureFlagsService, useValue: { isEnabled } }, HrOffice, { provide: AttendanceReportsService, useValue: reports },
        { provide: APP_GUARD, useClass: SignInGuard }, { provide: APP_GUARD, useClass: PermissionsGuard },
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
    reports.people.mockReset().mockResolvedValue({ data: [], meta: {} });
    reports.days.mockReset().mockResolvedValue({ data: [], meta: {} });
    reports.file.mockReset().mockResolvedValue({ name: 'late.csv', type: 'text/csv; charset=utf-8', content: Buffer.from('"ஆஷா"') });
  });
  afterAll(() => app.close());

  it('need the right to change people, and attendance switched on', async () => {
    expect(await everything()).toEqual([200, 200, 200, 200]);
    const before = calls();
    signedIn.permissions = ['employee:read', 'report:view', 'report:export'];
    expect(await everything()).toEqual([403, 403, 403, 403]);
    delete signedIn.permissions;
    isEnabled.mockResolvedValue(false);
    expect(await everything()).toEqual([403, 403, 403, 403]);
    expect(calls()).toBe(before);
  });

  it.each(['apiKeyId', 'supportSessionId'])('give no file with %s', async (kind) => {
    signedIn[kind] = 'x';
    expect(await everything()).toEqual([200, 200, 200, 403]);
    expect(reports.file).not.toHaveBeenCalled();
  });

  it('what is asked for goes on as it was sent', async () => {
    await read('attendance', { ...PERIOD, shopId: 'none' }).expect(200);
    expect(reports.people).toHaveBeenLastCalledWith(caller, { ...PERIOD, shopId: 'none' });
    for (const report of ['late', 'absent']) {
      await read(report, { ...PERIOD, shopId: ID }).expect(200);
      expect(reports.days).toHaveBeenLastCalledWith(caller, report, { ...PERIOD, shopId: ID });
    }
    for (const report of ['attendance', 'late', 'absent']) {
      await download(report, { ...FILE, shopId: ID, search: 'asha' }).expect(200);
      expect(reports.file).toHaveBeenLastCalledWith(caller, report, { ...FILE, shopId: ID, search: 'asha' });
    }
  });

  it('a file has its name and its type, and no cache keeps it', async () => {
    const { headers, text } = await download('late').expect(200);
    expect(headers).toMatchObject({ 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="late.csv"', 'cache-control': 'no-store' });
    expect(text).toBe('"ஆஷா"');
  });

  it('names the field that is wrong, in a sentence', async () => {
    const wrong: [string, object, string][] = [
      ['late', {}, 'from'], ['late', { from: PERIOD.from }, 'to'], ['late', { ...PERIOD, from: '2026-02-30' }, 'from'], ['late', { ...PERIOD, to: '0999-12-24' }, 'to'], ['absent', { ...PERIOD, shopId: 'x' }, 'shopId'],
      ['attendance', { ...PERIOD, search: 'a' }, 'search'],
    ];
    for (const [report, query, field] of wrong) {
      const { error } = (await read(report, query).expect(400)).body;
      expect([report, query, error.details?.field]).toEqual([report, query, field]);
      expect(error.message).toMatch(/^[A-Z].*[.]$/);
    }
    for (const [body, field] of [[PERIOD, 'format'], [{ ...FILE, format: 'xls' }, 'format'], [{ ...FILE, search: 5 }, 'search'], [{ ...FILE, search: 'x'.repeat(101) }, 'search'], [{ ...FILE, people: 3 }, 'people']] as const) {
      expect((await download('late', body).expect(400)).body.error.details?.field).toBe(field);
    }
    expect((await download('salary').expect(400)).body.error.details?.field).toBe('report');
    await read('salary').expect(404);
    expect(calls()).toBe(0);
  });
});
