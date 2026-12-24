import { type ExecutionContext, type INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { HrJobController } from './hr-job.controller';
import { HrJobService } from './hr-job.service';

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

const CHANGE = { from: '2027-01-15', reason: 'Asked by the shop' };
const LAST_DAY = { day: '2027-01-31', kind: 'RESIGNED' };
const BODIES = { job: CHANGE, 'job/take-back': { from: '2027-01-15' }, 'joining-day': { day: '2027-01-15', reason: 'Starts later' }, 'last-day': LAST_DAY, 'last-day/take-back': { reason: 'Stays after all' } };
const without = (body: object, field: string) => Object.fromEntries(Object.entries(body).filter(([key]) => key !== field));

describe('the addresses of the job history over HTTP', () => {
  let app: INestApplication;
  const isEnabled = jest.fn();
  const jobs = { of: jest.fn(), change: jest.fn(), takeBack: jest.fn(), changeJoiningDay: jest.fn(), setLastDay: jest.fn(), takeBackLastDay: jest.fn() };
  const read = (id = ID) => request(app.getHttpServer()).get(`/api/v1/employees/${id}/job`);
  const send = (path: string, body: object, id = ID) => request(app.getHttpServer()).post(`/api/v1/employees/${id}/${path}`).send(body);
  const field = async (sent: request.Test) => {
    const { error } = (await sent.expect(400)).body;
    expect(error).toMatchObject({ code: 'BAD_REQUEST', message: expect.stringMatching(/^[A-Z][^.]*\.$/) });
    return error.details.field;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [HrJobController],
      providers: [{ provide: FeatureFlagsService, useValue: { isEnabled } }, { provide: HrJobService, useValue: jobs }, { provide: APP_GUARD, useClass: SignInGuard }],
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
    for (const mock of Object.values(jobs)) mock.mockReset().mockResolvedValue({ version: 1 });
  });

  afterAll(() => app.close());

  it('are closed while the company does not have the job history, whatever is sent', async () => {
    isEnabled.mockResolvedValue(false);
    for (const sent of [read(), ...Object.keys(BODIES).map((path) => send(path, {}))]) {
      expect((await sent.expect(403)).body.error).toMatchObject({ code: 'NOT_SWITCHED_ON', message: 'This part of HR is not switched on for your company yet.' });
    }
    expect(isEnabled).toHaveBeenCalledWith('c1', 'hr-people');
  });

  // Only what HrPeopleGuard does. The guards for API keys and support access come before it and are stricter.
  it('are not changed with an API key or through support access, while this module lets both read', async () => {
    for (const kind of ['apiKeyId', 'supportSessionId']) {
      signedIn[kind] = 'x';
      await read().expect(200);
      for (const [path, body] of Object.entries(BODIES)) await send(path, body).expect(403);
      delete signedIn[kind];
    }
    for (const mock of [jobs.change, jobs.takeBack, jobs.changeJoiningDay, jobs.setLastDay, jobs.takeBackLastDay]) expect(mock).not.toHaveBeenCalled();
  });

  it('answer with the job of one employee', async () => {
    expect((await read().expect(200)).body).toEqual({ version: 1 });
    expect(jobs.of).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c1' }), ID);
    await read('x').expect(400);
    for (const [path, body] of Object.entries(BODIES)) {
      await send(path, body).expect(200);
      await send(path, { ...body, version: 3 }).expect(200);
      expect(await field(send(path, { ...body, version: '3' }))).toBe('version');
      expect(await field(send(path, { ...body, status: 'EXITED' }))).toBe('status');
      await send(path, body, 'x').expect(400);
    }
    expect(jobs.takeBack).toHaveBeenLastCalledWith(expect.anything(), ID, { from: '2027-01-15', version: 3 });
  });

  it('take a change with the fields that change, tidied, and tell none from not sent', async () => {
    const whole = { shopId: ID, departmentId: ID, designation: 'Senior cashier', managerId: ID, employmentType: 'PART_TIME', legalGroup: 'WORKER', apprentice: false };
    await send('job', { ...CHANGE, ...whole }).expect(200);
    expect(jobs.change).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c1' }), ID, { ...CHANGE, ...whole });
    await send('job', { from: '2027-01-15', reason: '  Asked  by the shop ', designation: ' Senior   cashier ' }).expect(200);
    expect(jobs.change).toHaveBeenLastCalledWith(expect.anything(), ID, { ...CHANGE, designation: 'Senior cashier' });
    const none = { shopId: null, departmentId: null, managerId: null, legalGroup: null };
    await send('job', { ...CHANGE, ...none, designation: '  ' }).expect(200);
    expect(jobs.change).toHaveBeenLastCalledWith(expect.anything(), ID, { ...CHANGE, ...none, designation: null });
  });

  it('name the field that is wrong or missing', async () => {
    for (const [path, body] of Object.entries(BODIES)) for (const key of Object.keys(body)) expect(await field(send(path, without(body, key)))).toBe(key);
    for (const [key, value] of [
      ['from', '2027-02-30'], ['from', '15 January'], ['reason', '  '], ['reason', 'x'.repeat(501)], ['shopId', 'x'], ['departmentId', ''], ['designation', 7], ['designation', 'x'.repeat(101)], ['managerId', 5],
      ['employmentType', null], ['employmentType', 'DAILY'], ['legalGroup', 'OWNER'], ['apprentice', null], ['apprentice', 'false'],
    ] as const) {
      expect(await field(send('job', { ...CHANGE, [key]: value }))).toBe(key);
    }
    for (const [key, value] of [['day', '31-01-2027'], ['kind', 'LEFT'], ['kind', null], ['reason', 'x'.repeat(501)], ['reason', 5]] as const) expect(await field(send('last-day', { ...LAST_DAY, [key]: value }))).toBe(key);
    await send('last-day', { ...LAST_DAY, reason: ' ' }).expect(200);
    expect(jobs.setLastDay).toHaveBeenLastCalledWith(expect.anything(), ID, { ...LAST_DAY, reason: null });
  });

  it('declare what they take and answer, field by field', () => {
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const schemas = document.components!.schemas as Record<string, { properties: Record<string, object>; required?: string[] }>;
    const fields = (name: string) => Object.keys(schemas[name].properties).sort();
    expect(fields('JobDto')).toEqual(['canChange', 'hrLogin', 'joiningDay', 'lastDay', 'leads', 'lines', 'version']);
    expect(fields('JobLineDto')).toEqual(['apprentice', 'at', 'by', 'changed', 'department', 'designation', 'employmentType', 'from', 'legalGroup', 'manager', 'reason', 'shop', 'state']);
    expect(fields('JobLastDayDto')).toEqual(['at', 'by', 'day', 'kind', 'loginClosedAt', 'loginSendsUntil', 'reason']);
    expect(schemas.ChangeJobDto.required).toEqual(['from', 'reason']);
    expect(schemas.SetLastDayDto.required).toEqual(['day', 'kind']);
    for (const [path, methods] of Object.entries(document.paths)) {
      for (const [method, operation] of Object.entries(methods as Record<string, { requestBody?: object; responses: Record<string, object> }>)) {
        expect({ path, method, ok: JSON.stringify(operation.responses['200']) }).toEqual({ path, method, ok: expect.stringContaining('JobAnswerDto') });
        if (method === 'post') expect(JSON.stringify(operation.requestBody)).toMatch(/schemas\/\w+Dto/);
      }
    }
  });
});
