import { type ExecutionContext, type INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { FeatureFlagsService } from '../../../common/workflow-engine/ops/feature-flags.service';
import { PayrollService } from '../payroll.service';
import { CoversService } from './covers.service';
import { EmployeePayController } from './employee-pay.controller';
import { EmployeePayService } from './employee-pay.service';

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

const PF = { month: '2027-01', cover: 'PF_ONLY', employeeOn: 'FULL_PAY', employerOn: 'CEILING', reason: 'They asked for it', version: 3 };
const ESI = { month: '2027-01', cover: 'OUT', reason: null, version: 3 };
const FACTS = { disabilityFrom: '2027-01-15', notPaidFrom: '2027-01', notPaidReason: 'Partner', version: 3 };
const END = { lastDay: '2027-03-31', reason: 'New contract' };
const TAX = { halfYear: '2026-10-01', amount: 930, notBefore: null, reason: null, version: 0 };
const PERSON = { employeeId: ID, version: 3, pf: { month: '2027-01', cover: 'OUT' }, esi: null };
const MATERNITY = { paidBy: 'ESI', version: 3 };
/** Every address that changes something, and a body that fits. */
const BODIES = [
  [`employees/${ID}/pf`, PF], [`employees/${ID}/esi`, ESI], [`employees/${ID}/statutory`, FACTS], [`structure/${ID}/end`, END], ['covers/accept', { people: [PERSON] }], [`employees/${ID}/pt`, TAX], [`employees/${ID}/maternity`, MATERNITY],
] as const;
const READS = [`employees/${ID}/pay`, 'covers'];
const without = (body: object, field: string) => Object.fromEntries(Object.entries(body).filter(([key]) => key !== field));

describe('the addresses of the pay of a person over HTTP', () => {
  let app: INestApplication;
  const isEnabled = jest.fn();
  const pay = { of: jest.fn(), setPf: jest.fn(), setEsi: jest.fn(), setFacts: jest.fn(), setTax: jest.fn(), setMaternity: jest.fn() };
  const covers = { list: jest.fn(), accept: jest.fn() };
  const payroll = { removeStructureLine: jest.fn() };
  const get = (path: string) => request(app.getHttpServer()).get(`/api/v1/payroll/${path}`);
  const post = (path: string, body: object) => request(app.getHttpServer()).post(`/api/v1/payroll/${path}`).send(body);
  const field = async (sent: request.Test) => {
    const { error } = (await sent.expect(400)).body;
    expect(error).toMatchObject({ code: 'BAD_REQUEST', message: expect.stringMatching(/^[A-Z].*\.$/) });
    return error.details.field;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [EmployeePayController],
      providers: [
        { provide: FeatureFlagsService, useValue: { isEnabled } },
        { provide: EmployeePayService, useValue: pay },
        { provide: CoversService, useValue: covers },
        { provide: PayrollService, useValue: payroll },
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
    for (const mock of [pay, covers, payroll].flatMap((service) => Object.values(service))) mock.mockReset().mockResolvedValue({ version: 4 });
  });

  afterAll(() => app.close());

  it('are closed while the new payroll is switched off, whatever is sent', async () => {
    isEnabled.mockResolvedValue(false);
    for (const sent of [...READS.map(get), ...BODIES.map(([path]) => post(path, {}))]) expect((await sent.expect(403)).body.error).toMatchObject({ code: 'PAYROLL_OFF' });
  });

  // Only what PayrollSwitchGuard does. The guards for API keys and support access come before it and are stricter.
  it('are not changed with an API key or through support access', async () => {
    for (const kind of ['apiKeyId', 'supportSessionId']) {
      signedIn[kind] = 'x';
      for (const [path, body] of BODIES) await post(path, body).expect(403);
      delete signedIn[kind];
    }
    for (const mock of [pay.setPf, pay.setEsi, pay.setFacts, pay.setTax, pay.setMaternity, covers.accept, payroll.removeStructureLine]) expect(mock).not.toHaveBeenCalled();
  });

  it('hand on what is sent', async () => {
    const user = expect.objectContaining({ companyId: 'c1' });
    await get(READS[0]).expect(200);
    expect(pay.of).toHaveBeenLastCalledWith(user, ID, undefined);
    await get(`${READS[0]}?month=2027-04`).expect(200);
    expect(pay.of).toHaveBeenLastCalledWith(user, ID, '2027-04');
    await get('covers?month=2027-04&show=open').expect(200);
    expect(covers.list).toHaveBeenLastCalledWith(user, { month: '2027-04', show: 'open' });
    for (const [path, body] of BODIES) await post(path, body).expect(200);
    expect(pay.setPf).toHaveBeenLastCalledWith(user, ID, PF);
    expect(pay.setEsi).toHaveBeenLastCalledWith(user, ID, ESI);
    expect(pay.setFacts).toHaveBeenLastCalledWith(user, ID, FACTS);
    expect(payroll.removeStructureLine).toHaveBeenLastCalledWith(user, ID, END.lastDay, END.reason);
    expect(covers.accept).toHaveBeenLastCalledWith(user, { people: [PERSON] });
    expect(pay.setTax).toHaveBeenLastCalledWith(user, ID, TAX);
    expect(pay.setMaternity).toHaveBeenLastCalledWith(user, ID, MATERNITY);
    for (const paidBy of [undefined, null, 'EMPLOYEE']) expect(await field(post(`employees/${ID}/maternity`, { ...MATERNITY, paidBy }))).toBe('paidBy');
    const accepted = { ...PERSON, tax: { halfYear: '2026-10-01', amount: 930, month: '2027-01' } };
    await post('covers/accept', { people: [accepted] }).expect(200);
    expect(covers.accept).toHaveBeenLastCalledWith(user, { people: [accepted] });
  });

  it('take spaces for no reason', async () => {
    await post(BODIES[0][0], { ...PF, reason: '  ' }).expect(200);
    expect(pay.setPf).toHaveBeenLastCalledWith(expect.anything(), ID, { ...PF, reason: null });
    expect(await field(post(BODIES[3][0], { ...END, reason: '  ' }))).toBe('reason');
  });

  it('name the field that is wrong, missing or not known', async () => {
    for (const [path, body] of BODIES) {
      for (const key of Object.keys(body)) expect([path, await field(post(path, without(body, key)))]).toEqual([path, key]);
      expect(await field(post(path, { ...body, amounts: 5 }))).toBe('amounts');
    }
    const wrong: [(typeof BODIES)[number], object][] = [
      [BODIES[0], { month: '2027-1' }], [BODIES[0], { cover: 'IN' }], [BODIES[0], { employeeOn: null }], [BODIES[0], { employerOn: 'x' }], [BODIES[0], { reason: 5 }], [BODIES[0], { reason: 'x'.repeat(501) }],
      [BODIES[1], { month: null }], [BODIES[1], { cover: 'PF_ONLY' }], [BODIES[1], { version: '3' }], [BODIES[1], { version: -1 }],
      [BODIES[2], { disabilityFrom: '2027-02-30' }], [BODIES[2], { disabilityFrom: '0027-02-03' }], [BODIES[2], { notPaidFrom: '2027-01-01' }], [BODIES[2], { notPaidFrom: '' }], [BODIES[2], { notPaidReason: 'x'.repeat(501) }],
      [BODIES[3], { lastDay: 'March' }], [BODIES[3], { reason: null }],
      [BODIES[4], { people: [] }], [BODIES[4], { people: 'all' }], [BODIES[4], { people: Array(201).fill(PERSON) }],
      [BODIES[5], { halfYear: '2026-10' }], [BODIES[5], { amount: -1 }], [BODIES[5], { amount: 1.5 }], [BODIES[5], { notBefore: '2027-02-01' }], [BODIES[5], { month: 'x' }],
    ];
    for (const [[path, body], more] of wrong) expect([more, await field(post(path, { ...body, ...more }))]).toEqual([more, Object.keys(more)[0]]);
    // Inside the list.
    for (const [more, name] of [[{ employeeId: 'x' }, 'employeeId'], [{ version: null }, 'version'], [{ pf: { month: '2027-01' } }, 'cover'], [{ esi: { month: 'x', cover: 'IN', until: null } }, 'month'], [{ esi: { month: '2027-01', cover: 'IN' } }, 'until'], [{ why: 'x' }, 'why']] as const) {
      expect([more, await field(post('covers/accept', { people: [{ ...PERSON, ...more }] }))]).toEqual([more, name]);
    }
    for (const query of ['month=January', 'show=all', 'page=2']) expect(await field(get(`covers?${query}`))).toBe(query.split('=')[0]);
    await post('employees/x/pf', PF).expect(400);
  });

  it('declare what they answer, field by field', () => {
    const { schemas } = SwaggerModule.createDocument(app, new DocumentBuilder().build()).components as { schemas: Record<string, { properties: Record<string, object> }> };
    const fields = (name: string) => Object.keys(schemas[name].properties).sort();
    expect(fields('EmployeePayDto')).toEqual(['canChange', 'changes', 'esi', 'facts', 'firstMonth', 'lines', 'payType', 'pf', 'tax', 'tellsEsi', 'version', 'waits', 'wholeMonth', 'withoutKind']);
    expect(fields('CoverPersonDto')).toEqual(['employee', 'esi', 'hours', 'isPayHidden', 'mayDecide', 'pay', 'pf', 'tax', 'version', 'wages']);
    expect(fields('CoversDto')).toEqual(['month', 'open', 'people', 'tellsEsi']);
  });
});
