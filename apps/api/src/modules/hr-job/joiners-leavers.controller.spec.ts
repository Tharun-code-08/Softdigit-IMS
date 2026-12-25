import { type ExecutionContext, type INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { JoinersLeaversController } from './joiners-leavers.controller';
import { JoinersLeaversService } from './joiners-leavers.service';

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

describe('the report of joiners and leavers over HTTP', () => {
  let app: INestApplication;
  const isEnabled = jest.fn();
  const report = { list: jest.fn(), file: jest.fn() };
  const caller = expect.objectContaining({ id: 'u1' });
  const read = (query: object = PERIOD) => request(app.getHttpServer()).get('/api/v1/payroll/reports/joiners-and-leavers').query(query);
  const download = (body: object = FILE) => request(app.getHttpServer()).post('/api/v1/payroll/reports/joiners-and-leavers/file').send(body);
  const both = async () => [await read(), await download()].map(({ status, body }) => (status === 200 ? status : `${status} ${body.error.code}`));
  const calls = () => report.list.mock.calls.length + report.file.mock.calls.length;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [JoinersLeaversController],
      providers: [
        { provide: FeatureFlagsService, useValue: { isEnabled } }, { provide: JoinersLeaversService, useValue: report },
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
    report.list.mockReset().mockResolvedValue({ data: [], meta: {} });
    report.file.mockReset().mockResolvedValue({ name: 'joiners.csv', type: 'text/csv; charset=utf-8', content: Buffer.from('"ஆஷா"') });
  });
  afterAll(() => app.close());

  it('needs the right to change people', async () => {
    expect(await both()).toEqual([200, 200]);
    signedIn.permissions = ['employee:read', 'payroll:read', 'report:view', 'report:export'];
    expect(await both()).toEqual(['403 FORBIDDEN', '403 FORBIDDEN']);
    expect(calls()).toBe(2);
  });

  it('is closed while the switch of the company is off', async () => {
    isEnabled.mockResolvedValue(false);
    expect(await both()).toEqual(['403 NOT_SWITCHED_ON', '403 NOT_SWITCHED_ON']);
    expect(isEnabled).toHaveBeenCalledWith('c1', 'hr-people');
    expect(calls()).toBe(0);
  });

  it.each(['apiKeyId', 'supportSessionId'])('gives no file with %s', async (kind) => {
    signedIn[kind] = 'x';
    expect(await both()).toEqual([200, '403 FORBIDDEN']);
    expect(report.file).not.toHaveBeenCalled();
  });

  it('what is asked for goes on as it was sent', async () => {
    await read({ ...PERIOD, shopId: 'none' }).expect(200);
    expect(report.list).toHaveBeenLastCalledWith(caller, { ...PERIOD, shopId: 'none' });
    await download({ ...FILE, shopId: ID, search: 'asha' }).expect(200);
    expect(report.file).toHaveBeenLastCalledWith(caller, { ...FILE, shopId: ID, search: 'asha' });
  });

  it('a file has its name and its type, and no cache keeps it', async () => {
    const { headers, text } = await download().expect(200);
    expect(headers).toMatchObject({ 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="joiners.csv"', 'cache-control': 'no-store' });
    expect(text).toBe('"ஆஷா"');
  });

  it('names the field that is wrong', async () => {
    for (const [query, field] of [[{}, 'from'], [{ ...PERIOD, to: '2026-02-30' }, 'to'], [{ ...PERIOD, shopId: 'x' }, 'shopId'], [{ ...PERIOD, search: 'a' }, 'search']] as const) {
      expect((await read(query).expect(400)).body.error.details?.field).toBe(field);
    }
    for (const [body, field] of [[PERIOD, 'format'], [{ ...FILE, format: 'xls' }, 'format'], [{ ...FILE, pay: true }, 'pay']] as const) {
      expect((await download(body).expect(400)).body.error.details?.field).toBe(field);
    }
    expect(calls()).toBe(0);
  });
});
