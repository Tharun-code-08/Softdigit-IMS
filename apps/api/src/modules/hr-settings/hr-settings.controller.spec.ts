import { type ExecutionContext, type INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { RoleName } from '@prisma/client';
import request = require('supertest');
import { HrOffice } from '../../common/auth/hr-office.service';
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import type { RequestUser } from '../../common/types/request-user';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { DepartmentsService } from '../employees/departments.service';
import { EmployeesController } from '../employees/employees.controller';
import { EmployeesService } from '../employees/employees.service';
import { COMPANY_RULES } from './company-rules';
import { HrSettingsController } from './hr-settings.controller';
import { HrSettingsService } from './hr-settings.service';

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

const SET = { value: 'ACCEPT', from: '2027-01-15', reason: 'New phones for everybody' };
const without = (body: object, field: string) => Object.fromEntries(Object.entries(body).filter(([key]) => key !== field));

describe('the addresses of the HR settings and of a department over HTTP', () => {
  let app: INestApplication;
  const isEnabled = jest.fn();
  const settings = { list: jest.fn(), contacts: jest.fn(), set: jest.fn(), takeBack: jest.fn() };
  const departments = { list: jest.fn(), add: jest.fn(), change: jest.fn() };
  const call = (method: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object) => request(app.getHttpServer())[method](`/api/v1/${path}`).send(body);
  const field = async (sent: request.Test) => {
    const { error } = (await sent.expect(400)).body;
    expect(error).toMatchObject({ code: 'BAD_REQUEST', message: expect.stringMatching(/^[A-Z][^.]*\.$/) });
    return error.details.field;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [HrSettingsController, EmployeesController],
      providers: [
        { provide: FeatureFlagsService, useValue: { isEnabled } },
        { provide: HrSettingsService, useValue: settings },
        { provide: DepartmentsService, useValue: departments },
        { provide: EmployeesService, useValue: {} },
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
    for (const mock of [settings, departments].flatMap((service) => Object.values(service))) mock.mockReset().mockResolvedValue({ ok: true });
  });

  afterAll(() => app.close());

  it('are closed while the switch is off, but for the list of departments and adding one', async () => {
    isEnabled.mockResolvedValue(false);
    for (const [method, path] of [['get', 'hr-settings'], ['get', 'hr-settings/contacts'], ['post', 'hr-settings/NEW_PHONE'], ['delete', `hr-settings/NEW_PHONE/${ID}`], ['patch', `employees/departments/${ID}`]] as const) {
      expect((await call(method, path).expect(403)).body.error).toMatchObject({ code: 'NOT_SWITCHED_ON' });
    }
    expect(isEnabled.mock.calls.every(([companyId, feature]) => companyId === 'c1' && feature === 'hr-people')).toBe(true);
    await call('get', 'employees/departments').expect(200);
    await call('post', 'employees/departments', { name: 'Sales' }).expect(201);
  });

  it('are read, not changed, with an API key or through support access', async () => {
    for (const kind of ['apiKeyId', 'supportSessionId']) {
      signedIn[kind] = 'x';
      for (const path of ['hr-settings', 'hr-settings/contacts', 'employees/departments']) await call('get', path).expect(200);
      await call('post', 'hr-settings/NEW_PHONE', SET).expect(403);
      await call('delete', `hr-settings/NEW_PHONE/${ID}`).expect(403);
      await call('patch', `employees/departments/${ID}`, { archived: true }).expect(403);
      delete signedIn[kind];
    }
    for (const mock of [settings.set, settings.takeBack, departments.change]) expect(mock).not.toHaveBeenCalled();
  });

  it('take a setting, and name the field that is wrong or missing', async () => {
    await call('post', 'hr-settings/NEW_PHONE', { ...SET, reason: ' New  phones ', version: 0 }).expect(201);
    expect(settings.set).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c1' }), 'NEW_PHONE', { ...SET, reason: 'New phones', version: 0 });
    await call('post', 'hr-settings/HR_CONTACT', { ...SET, value: null }).expect(201);
    expect(settings.set).toHaveBeenLastCalledWith(expect.anything(), 'HR_CONTACT', { ...SET, value: null });
    for (const key of ['from', 'reason']) expect(await field(call('post', 'hr-settings/NEW_PHONE', without(SET, key)))).toBe(key);
    for (const [key, value] of [['from', '2027-02-30'], ['from', null], ['reason', '  '], ['reason', 'x'.repeat(501)], ['version', '1'], ['version', null], ['version', -1], ['until', '2027-01-20']] as const) {
      expect(await field(call('post', 'hr-settings/NEW_PHONE', { ...SET, [key]: value }))).toBe(key);
    }
    await call('delete', `hr-settings/NEW_PHONE/${ID}`).expect(200);
    expect(settings.takeBack).toHaveBeenLastCalledWith(expect.anything(), 'NEW_PHONE', ID, undefined);
    await call('delete', `hr-settings/NEW_PHONE/${ID}?version=3`).expect(200);
    expect(settings.takeBack).toHaveBeenLastCalledWith(expect.anything(), 'NEW_PHONE', ID, 3);
    expect(await field(call('delete', `hr-settings/NEW_PHONE/${ID}?version=three`))).toBe('version');
    await call('delete', 'hr-settings/NEW_PHONE/x').expect(400);
  });

  it('take a change of a department, and name the field that is wrong', async () => {
    await call('patch', `employees/departments/${ID}`, { name: '  Front   desk ', code: null, archived: false, version: 2 }).expect(200);
    expect(departments.change).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c1' }), ID, { name: 'Front desk', code: null, archived: false, version: 2 });
    await call('patch', `employees/departments/${ID}`, {}).expect(200);
    for (const [key, value] of [['name', null], ['name', ' '], ['name', 'x'.repeat(101)], ['code', 5], ['code', 'x'.repeat(21)], ['archived', 'false'], ['archived', null], ['version', 0], ['version', '2'], ['isActive', false]] as const) {
      expect(await field(call('patch', `employees/departments/${ID}`, { [key]: value }))).toBe(key);
    }
    await call('patch', 'employees/departments/x', {}).expect(400);
  });

  it('declare what they take and answer, field by field', () => {
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const schemas = document.components!.schemas as Record<string, { properties: Record<string, object>; required?: string[] }>;
    const fields = (name: string) => Object.keys(schemas[name].properties).sort();
    expect(fields('HrSettingDto')).toEqual(['coming', 'earlier', 'key', 'now', 'problem', 'version', 'whoMayChange']);
    expect(fields('HrSettingLineDto')).toEqual(['by', 'from', 'id', 'reason', 'text', 'value']);
    expect(fields('HrContactDto')).toEqual(['name', 'role', 'userId']);
    expect(schemas.SetHrSettingDto.required!.sort()).toEqual(['from', 'reason', 'value']);
    expect(document.paths['/api/v1/hr-settings/{key}/{id}'].delete!.parameters).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'version', in: 'query', required: false })]));
  });
});

/** Who may change what. What a change does is tested on a real database: test/hr-settings.e2e-spec.ts. */
describe('who may change the HR settings and the departments', () => {
  const prisma = { $transaction: jest.fn().mockRejectedValue(new Error('allowed')) };
  const services = (hrIsOn: boolean, partIsOn = true) => {
    const office = new HrOffice({ isEnabled: async (_: string, feature: string) => (feature === 'hr-office' ? hrIsOn : partIsOn) } as never);
    return { settings: new HrSettingsService(prisma as never, {} as never, office), departments: new DepartmentsService(prisma as never, {} as never, office) };
  };
  const actor = (more: Partial<RequestUser>) => ({ id: 'u1', companyId: 'c1', permissions: ['employee:write'], ...more }) as RequestUser;
  const outcome = (work: Promise<unknown>) => work.then(() => 'done', (error: { message: string; getResponse?: () => { code?: string } }) => error.getResponse?.().code ?? error.message);
  const changes = async (hrIsOn: boolean, more: Partial<RequestUser>) => {
    const { settings, departments } = services(hrIsOn);
    const user = actor(more);
    return Promise.all([
      settings.set(user, 'NEW_PHONE', SET), settings.takeBack(user, 'NEW_PHONE', ID),
      departments.add(user, { name: 'Sales' }), departments.change(user, ID, { archived: true }),
    ].map(outcome));
  };

  it.each([
    [false, { role: RoleName.ADMIN }, 'allowed'],
    [false, { role: RoleName.OWNER }, 'allowed'],
    [true, { role: RoleName.OWNER }, 'allowed'],
    [true, { role: RoleName.SALES, isHr: true }, 'allowed'],
    [true, { role: RoleName.STAFF, isHr: true }, 'allowed'],
    [true, { role: RoleName.ADMIN }, 'PEOPLE_READ_ONLY'],
    [true, { role: RoleName.ADMIN, seesPay: true }, 'PEOPLE_READ_ONLY'],
  ])('with an HR role in the company %s, %j: %s', async (hrIsOn, more, expected) => {
    expect(await changes(hrIsOn, more)).toEqual([expected, expected, expected, expected]);
  });

  it('a setting for the Owner alone is changed by nobody else, with an HR role in the company or without', async () => {
    const replaced = jest.replaceProperty(COMPANY_RULES, 'NEW_PHONE', { ...COMPANY_RULES.NEW_PHONE, whoMayChange: 'OWNER' });
    try {
      expect((await changes(false, { role: RoleName.ADMIN })).slice(0, 2)).toEqual(['OWNER_ONLY', 'OWNER_ONLY']);
      expect((await changes(true, { role: RoleName.ADMIN })).slice(0, 2)).toEqual(['PEOPLE_READ_ONLY', 'PEOPLE_READ_ONLY']);
      expect((await changes(true, { role: RoleName.STAFF, isHr: true })).slice(0, 2)).toEqual(['OWNER_ONLY', 'OWNER_ONLY']);
      for (const hrIsOn of [false, true]) expect((await changes(hrIsOn, { role: RoleName.OWNER })).slice(0, 2)).toEqual(['allowed', 'allowed']);
    } finally {
      replaced.restore();
    }
  });

  it('a setting that came with a switch is not there for a company without it', async () => {
    const replaced = jest.replaceProperty(COMPANY_RULES, 'NEW_PHONE', { ...COMPANY_RULES.NEW_PHONE, feature: 'hr-attendance' });
    try {
      const owner = actor({ role: RoleName.OWNER });
      for (const [partIsOn, expected] of [[false, 'SETTING_UNKNOWN'], [true, 'allowed']] as const) {
        const { settings } = services(false, partIsOn);
        expect(await outcome(settings.set(owner, 'NEW_PHONE', SET))).toBe(expected);
        expect(await outcome(settings.takeBack(owner, 'NEW_PHONE', ID))).toBe(expected);
        const show = jest.spyOn(settings as unknown as { show: (companyId: string, keys: string[]) => Promise<unknown> }, 'show').mockImplementation(async (_, keys) => keys);
        expect(await settings.list(owner)).toEqual(partIsOn ? ['NEW_PHONE', 'HR_CONTACT', 'FORGOTTEN_CHECK_OUT', 'CORRECTION_DAYS', 'FACE_CHECK', 'LEAVE_YEAR_START', 'LEAVE_FROM', 'NOT_ENOUGH_LEAVE', 'DECIDES_LEAVE', 'DECIDES_CORRECTION', 'DECIDES_PERMISSION', 'PERMISSION_LIMITS', 'UNANSWERED', 'CLOSE_FROM'] : ['HR_CONTACT']);
        show.mockRestore();
      }
    } finally {
      replaced.restore();
    }
  });

  describe('where the days of a month come from for the pay', () => {
    const TYPED = { value: 'TYPED', from: '2026-10-01', reason: 'No attendance yet' };
    const answers = (permissions: string[], key: string, partIsOn = true) => {
      const { settings } = services(true, partIsOn);
      // The Owner, so that nothing but the right decides.
      const user = actor({ role: RoleName.OWNER, permissions });
      return Promise.all([settings.set(user, key, key === 'DAYS_FROM' ? TYPED : SET), settings.takeBack(user, key, ID)].map(outcome));
    };

    it('is changed with the right to change pay, and the settings about people with the right to change them', async () => {
      expect(await answers(['payroll:manage'], 'DAYS_FROM')).toEqual(['allowed', 'allowed']);
      for (const permissions of [['payroll:read'], ['employee:write']]) expect(await answers(permissions, 'DAYS_FROM')).toEqual(['Missing permission', 'Missing permission']);
      expect(await answers(['payroll:manage'], 'NEW_PHONE')).toEqual(['Missing permission', 'Missing permission']);
    });

    it('is not there for a company without the new payroll', async () => {
      expect(await answers(['payroll:manage'], 'DAYS_FROM', false)).toEqual(['SETTING_UNKNOWN', 'SETTING_UNKNOWN']);
    });

    it('is listed for whoever sees pay, and the others for whoever changes people; nobody gets an empty list', async () => {
      const listed = async (permissions: string[], partIsOn = true) => {
        const { settings } = services(true, partIsOn);
        jest.spyOn(settings as unknown as { show: (companyId: string, keys: string[]) => Promise<unknown> }, 'show').mockImplementation(async (_, keys) => keys);
        return settings.list(actor({ permissions })).catch((error: { message: string; status: number }) => `${error.status} ${error.message}`);
      };
      const ABOUT_PEOPLE = ['NEW_PHONE', 'HR_CONTACT', 'FORGOTTEN_CHECK_OUT', 'CORRECTION_DAYS', 'FACE_CHECK', 'LEAVE_YEAR_START', 'LEAVE_FROM', 'NOT_ENOUGH_LEAVE', 'DECIDES_LEAVE', 'DECIDES_CORRECTION', 'DECIDES_PERMISSION', 'PERMISSION_LIMITS', 'UNANSWERED', 'CLOSE_FROM'];
      expect(await listed(['payroll:read'])).toEqual(['DAYS_FROM', 'ONE_DAY_PAY', 'CUT_LATE', 'PAY_DAY', 'PAYROLL_APPROVAL']);
      expect(await listed(['employee:write'])).toEqual(ABOUT_PEOPLE);
      expect(await listed(['employee:write', 'payroll:read'])).toEqual([...ABOUT_PEOPLE, 'DAYS_FROM', 'ONE_DAY_PAY', 'CUT_LATE', 'PAY_DAY', 'PAYROLL_APPROVAL']);
      expect(await listed(['employee:write', 'payroll:read'], false)).toEqual(['NEW_PHONE', 'HR_CONTACT']);
      expect(await listed(['payroll:read'], false)).toBe('403 Missing permission');
    });

    it.each([undefined, null, 'typed', 1, {}, ['TYPED']])('cannot be %j', async (value) => {
      await expect(services(true).settings.set(actor({ role: RoleName.OWNER, permissions: ['payroll:manage'] }), 'DAYS_FROM', { ...TYPED, value })).rejects.toMatchObject({ status: 400, response: { details: { field: 'value' } } });
    });
  });

  it('who confirms changes of pay is for the Owner alone, with a fresh code; the other settings need none', async () => {
    const ALL = { ...SET, value: 'OWNER_ALL' };
    const answers = (more: Partial<RequestUser>, key = 'PAYROLL_APPROVAL', partIsOn = true) => {
      const { settings } = services(true, partIsOn);
      const user = actor({ role: RoleName.OWNER, permissions: ['payroll:manage'], ...more });
      return Promise.all([settings.set(user, key, key === 'PAYROLL_APPROVAL' ? ALL : SET), settings.takeBack(user, key, ID)].map(outcome));
    };
    expect(await answers({})).toEqual(['allowed', 'allowed']);
    expect(await answers({ hrCodeNeeded: true })).toEqual(['HR_CODE_REQUIRED', 'HR_CODE_REQUIRED']);
    expect(await answers({ hrCodeNeeded: true, permissions: ['employee:write'] }, 'NEW_PHONE')).toEqual(['allowed', 'allowed']);
    expect(await answers({ role: RoleName.SALES, isHr: true })).toEqual(['OWNER_ONLY', 'OWNER_ONLY']);
    expect(await answers({}, 'PAYROLL_APPROVAL', false)).toEqual(['SETTING_UNKNOWN', 'SETTING_UNKNOWN']);
  });

  it('an unknown setting is not found, also by a name every object has', async () => {
    const { settings } = services(false);
    for (const key of ['LEAVE_DAYS', 'new_phone', 'constructor']) {
      expect(await outcome(settings.set(actor({ role: RoleName.OWNER }), key, SET))).toBe('SETTING_UNKNOWN');
      expect(await outcome(settings.takeBack(actor({ role: RoleName.OWNER }), key, ID))).toBe('SETTING_UNKNOWN');
    }
  });

  it.each([
    ['NEW_PHONE', [undefined, null, 'WARN', 'flag', 1, {}, ['ACCEPT']], ['FLAG', 'ACCEPT']],
    ['FORGOTTEN_CHECK_OUT', [undefined, null, 'OPEN', 'close', true, ['CLOSE']], ['CLOSE', 'LEAVE_OPEN']],
    ['CORRECTION_DAYS', [undefined, null, 0, 32, -1, 7.5, '7', [7]], [1, 7, 31]],
    ['NOT_ENOUGH_LEAVE', [undefined, null, '', 'unpaid', ['REFUSE']], ['UNPAID', 'REFUSE']],
    ['DECIDES_LEAVE', [undefined, null, '', 'HR', ['MANAGER']], ['MANAGER', 'HR_ONLY', 'MANAGER_THEN_HR']],
    ['DECIDES_CORRECTION', [undefined, null, '', 'manager'], ['MANAGER', 'HR_ONLY', 'MANAGER_THEN_HR']],
  ])('%s takes its own values and no others', async (key, wrong, right) => {
    const set = (value: unknown) => services(false).settings.set(actor({ role: RoleName.OWNER }), key, { ...SET, value });
    for (const value of wrong) await expect(set(value)).rejects.toMatchObject({ status: 400, response: { details: { field: 'value' } } });
    for (const value of right) expect(await outcome(set(value))).toBe('allowed');
  });
});
