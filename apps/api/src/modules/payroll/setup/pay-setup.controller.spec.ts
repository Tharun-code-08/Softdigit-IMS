import { type ExecutionContext, type INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { FeatureFlagsService } from '../../../common/workflow-engine/ops/feature-flags.service';
import { LocalBodiesService } from './local-bodies.service';
import { PaySetupController } from './pay-setup.controller';
import { PaySetupService } from './pay-setup.service';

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

const SETUP = { defaultShopId: ID, pfRegistered: true, pfCode: 'TNMAS0012345000', pfSince: '2024-04-01', esiRegistered: null, esiCode: null, esiSince: null, version: 3 };
const START = { firstMonth: '2027-01', endOldDeductions: true, deleteDrafts: false, version: 3 };
const PLACE = { name: 'Madurai', kind: 'TOWN', version: 3 };
const AMOUNTS = { from: '2026-10-01', amounts: [0, 135, 315, 690, 1025, 1250], document: 'Council notice 12', documentDate: '2026-10-05', version: 3 };
const SHOP = { state: 'TN', localBodyId: ID, version: 3 };
const TAKE_BACK = 'start?bringBack=true&version=3';
/** Every address that changes something with a body, and one that fits. */
const BODIES = [
  ['patch', 'setup', SETUP], ['post', 'start', START], ['post', 'local-bodies', PLACE], ['post', `local-bodies/${ID}/confirm`, AMOUNTS], ['put', `shops/${ID}/place`, SHOP],
] as const;
const DELETES = [TAKE_BACK, `local-bodies/${ID}?version=3`];
const without = (body: object, field: string) => Object.fromEntries(Object.entries(body).filter(([key]) => key !== field));

describe('the addresses of Pay setup over HTTP', () => {
  let app: INestApplication;
  const isEnabled = jest.fn();
  const setup = { get: jest.fn(), save: jest.fn(), start: jest.fn(), takeBackStart: jest.fn() };
  const places = { list: jest.fn(), add: jest.fn(), remove: jest.fn(), confirm: jest.fn(), setShopPlace: jest.fn() };
  const call = (method: 'get' | 'put' | 'post' | 'patch' | 'delete', path: string, body?: object) => request(app.getHttpServer())[method](`/api/v1/payroll/${path}`).send(body);
  const field = async (sent: request.Test) => {
    const { error } = (await sent.expect(400)).body;
    expect(error).toMatchObject({ code: 'BAD_REQUEST', message: expect.stringMatching(/^[A-Z][^.]*\.$/) });
    return error.details.field;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [PaySetupController],
      providers: [
        { provide: FeatureFlagsService, useValue: { isEnabled } },
        { provide: PaySetupService, useValue: setup },
        { provide: LocalBodiesService, useValue: places },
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
    for (const mock of [setup, places].flatMap((service) => Object.values(service))) mock.mockReset().mockResolvedValue({ version: 4 });
  });

  afterAll(() => app.close());

  it('are closed while the new payroll is switched off, whatever is sent', async () => {
    isEnabled.mockResolvedValue(false);
    for (const sent of [call('get', 'setup'), call('get', 'local-bodies'), ...BODIES.map(([method, path]) => call(method, path, {})), ...DELETES.map((path) => call('delete', path))]) {
      expect((await sent.expect(403)).body.error).toMatchObject({ code: 'PAYROLL_OFF' });
    }
  });

  // Only what PayrollSwitchGuard does. The guards for API keys and support access come before it and are stricter.
  it('are not changed with an API key or through support access, while this module lets both read', async () => {
    for (const kind of ['apiKeyId', 'supportSessionId']) {
      signedIn[kind] = 'x';
      for (const path of ['setup', 'local-bodies']) await call('get', path).expect(200);
      for (const [method, path, body] of BODIES) await call(method, path, body).expect(403);
      for (const path of DELETES) await call('delete', path).expect(403);
      delete signedIn[kind];
    }
    for (const mock of [setup.save, setup.start, setup.takeBackStart, places.add, places.remove, places.confirm, places.setShopPlace]) expect(mock).not.toHaveBeenCalled();
  });

  it('hand on what is sent', async () => {
    const user = expect.objectContaining({ companyId: 'c1' });
    await call('get', 'setup').expect(200);
    expect(setup.get).toHaveBeenLastCalledWith(user, undefined);
    await call('get', 'setup?month=2027-01').expect(200);
    expect(setup.get).toHaveBeenLastCalledWith(user, '2027-01');
    await call('patch', 'setup', { ...SETUP, pfCode: ' TNMAS0012345000 ' }).expect(200);
    expect(setup.save).toHaveBeenLastCalledWith(user, SETUP);
    await call('post', 'start', START).expect(200);
    expect(setup.start).toHaveBeenLastCalledWith(user, START);
    await call('post', 'local-bodies', PLACE).expect(201);
    expect(places.add).toHaveBeenLastCalledWith(user, PLACE);
    await call('post', `local-bodies/${ID}/confirm`, AMOUNTS).expect(200);
    expect(places.confirm).toHaveBeenLastCalledWith(user, ID, AMOUNTS);
    await call('put', `shops/${ID}/place`, SHOP).expect(200);
    expect(places.setShopPlace).toHaveBeenLastCalledWith(user, ID, SHOP);
    await call('delete', `local-bodies/${ID}?version=3`).expect(200);
    expect(places.remove).toHaveBeenLastCalledWith(user, ID, 3);
  });

  it('take the start back with the old deductions or without them, and nothing in between', async () => {
    for (const [word, bringBack] of [['true', true], ['false', false]] as const) {
      await call('delete', `start?bringBack=${word}&version=3`).expect(200);
      expect(setup.takeBackStart).toHaveBeenLastCalledWith(expect.anything(), bringBack, 3);
    }
    for (const query of ['version=3', 'bringBack=&version=3', 'bringBack=no&version=3', 'bringBack=1&version=3']) expect(await field(call('delete', `start?${query}`))).toBe('bringBack');
    for (const query of ['bringBack=true', 'bringBack=true&version=x', 'bringBack=true&version=-1']) expect(await field(call('delete', `start?${query}`))).toBe('version');
  });

  it('name the field that is wrong, missing or not known', async () => {
    for (const [method, path, body] of BODIES) {
      for (const key of Object.keys(body)) expect([path, await field(call(method, path, without(body, key)))]).toEqual([path, key]);
      for (const version of ['3', null, -1, 1.5]) expect(await field(call(method, path, { ...body, version }))).toBe('version');
      expect(await field(call(method, path, { ...body, amount: 5 }))).toBe('amount');
    }
    const wrong: [(typeof BODIES)[number], object][] = [
      [BODIES[0], { defaultShopId: 'main' }], [BODIES[0], { pfRegistered: 'false' }], [BODIES[0], { pfCode: 5 }], [BODIES[0], { esiCode: 'x'.repeat(31) }], [BODIES[0], { esiSince: '2024-02-30' }],
      [BODIES[1], { firstMonth: 202701 }], [BODIES[1], { endOldDeductions: 'true' }], [BODIES[1], { deleteDrafts: null }],
      [BODIES[2], { kind: 'CITY' }], [BODIES[2], { name: '  ' }], [BODIES[2], { name: 'x'.repeat(101) }],
      [BODIES[3], { from: 'October' }], [BODIES[3], { amounts: '0, 135' }], [BODIES[3], { document: '' }], [BODIES[3], { documentDate: null }],
      [BODIES[4], { state: null }], [BODIES[4], { localBodyId: 'chennai' }],
    ];
    for (const [[method, path, body], more] of wrong) expect([more, await field(call(method, path, { ...body, ...more }))]).toEqual([more, Object.keys(more)[0]]);
    await call('post', 'local-bodies/x/confirm', AMOUNTS).expect(400);
    // Chennai has one name, so nobody has to type it.
    await call('post', 'local-bodies', { kind: 'CHENNAI', version: 3 }).expect(201);
  });

  it('declare what they answer, field by field', () => {
    const { schemas } = SwaggerModule.createDocument(app, new DocumentBuilder().build()).components as { schemas: Record<string, { properties: Record<string, object> }> };
    const fields = (name: string) => Object.keys(schemas[name].properties).sort();
    expect(fields('PaySetupDto')).toEqual([
      'defaultShopId', 'endedPeople', 'esiCode', 'esiRegistered', 'esiSince', 'firstMonth', 'missing', 'month', 'pfCode', 'pfRegistered', 'pfSince', 'tellsCovers', 'version', 'warnings',
    ]);
    expect(fields('LocalBodiesDto')).toEqual(['halfYears', 'places', 'shops', 'upTo', 'version']);
  });
});
