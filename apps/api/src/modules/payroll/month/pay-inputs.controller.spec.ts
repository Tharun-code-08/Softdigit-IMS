import { type ExecutionContext, type INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { FeatureFlagsService } from '../../../common/workflow-engine/ops/feature-flags.service';
import { PayInputsController } from './pay-inputs.controller';
import { PayInputsService } from './pay-inputs.service';

const ID = '7c0e6d2a-1111-4222-8333-944444444444';
const KEY = '7c0e6d2a-1111-4222-8333-944444444445';
const signedIn: Record<string, unknown> = {};

/** Stands in for sign-in. */
@Injectable()
class SignInGuard {
  canActivate(context: ExecutionContext) {
    context.switchToHttp().getRequest().user = { id: 'u1', companyId: 'c1', role: 'OWNER', ...signedIn };
    return true;
  }
}

const COMMON = { employeeId: ID, month: '2027-01', reason: 'Festival', key: KEY };
const BONUS = { ...COMMON, kind: 'EARNING', componentId: ID, amount: '5000.50' };
const ARREARS = { ...COMMON, kind: 'ARREARS_BY_HAND', amount: '750' };
const MISSED = { ...COMMON, kind: 'PF_MISSED', missedMonth: '2026-12', paidBy: 'EMPLOYEE', consentReference: 'PF/12' };
const DAYS = { ...COMMON, kind: 'UNPAID_DAYS', number: '1.5', replaces: null };
const HELD = { ...COMMON, kind: 'HOLD', reason: 'Keys not returned' };
const LEAVE = { ...COMMON, kind: 'LEAVE_DAYS', number: '5', replaces: null, runId: ID };
const without = (body: object, field: string) => Object.fromEntries(Object.entries(body).filter(([key]) => key !== field));

describe('the addresses of what is typed for a month over HTTP', () => {
  let app: INestApplication;
  const isEnabled = jest.fn();
  const inputs = { list: jest.fn(), add: jest.fn(), takeOut: jest.fn() };
  const call = (method: 'get' | 'post' | 'delete', path = '', body?: object) => request(app.getHttpServer())[method](`/api/v1/payroll/inputs${path}`).send(body);
  /** The field and the sentence of a refusal. */
  const wrong = async (sent: request.Test) => {
    const { error } = (await sent.expect(400)).body;
    return [error.details.field, error.message];
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [PayInputsController],
      providers: [{ provide: FeatureFlagsService, useValue: { isEnabled } }, { provide: PayInputsService, useValue: inputs }, { provide: APP_GUARD, useClass: SignInGuard }],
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
    for (const mock of Object.values(inputs)) mock.mockReset().mockResolvedValue({ ok: true });
  });
  afterAll(() => app.close());

  it('are closed while the new payroll is switched off, for reading too', async () => {
    isEnabled.mockResolvedValue(false);
    for (const sent of [call('get', '?month=2027-01'), call('post', '', {}), call('delete', `/${ID}`)]) expect((await sent.expect(403)).body.error).toMatchObject({ code: 'PAYROLL_OFF' });
  });

  it('are only read with an API key or through support access', async () => {
    for (const kind of ['apiKeyId', 'supportSessionId']) {
      signedIn[kind] = 'x';
      await call('get', '?month=2027-01').expect(200);
      await call('post', '', BONUS).expect(403);
      await call('delete', `/${ID}`).expect(403);
      delete signedIn[kind];
    }
    expect(inputs.add).not.toHaveBeenCalled();
    expect(inputs.takeOut).not.toHaveBeenCalled();
  });

  it('hand on what is sent', async () => {
    const user = expect.objectContaining({ companyId: 'c1' });
    await call('get', '?month=2027-01').expect(200);
    expect(inputs.list).toHaveBeenLastCalledWith(user, '2027-01', false, undefined);
    await call('get', '?month=2027-01&ownerOnly=true').expect(200);
    expect(inputs.list).toHaveBeenLastCalledWith(user, '2027-01', true, undefined);
    await call('get', `?month=2027-01&runId=${ID}`).expect(200);
    expect(inputs.list).toHaveBeenLastCalledWith(user, '2027-01', false, ID);
    for (const body of [BONUS, { ...BONUS, kind: 'DEDUCTION' }, ARREARS, DAYS, { ...DAYS, replaces: ID }, { ...DAYS, kind: 'HOURS', number: '0' }, { ...ARREARS, amount: '999999999.99' }, { ...ARREARS, kind: 'INCOME_TAX' }, { ...ARREARS, kind: 'COURT_ORDER' }, MISSED, { ...MISSED, paidBy: 'COMPANY', consentReference: null }, HELD, { ...BONUS, runId: ID }, { ...HELD, runId: ID }, { ...ARREARS, kind: 'GRATUITY', runId: ID }, LEAVE, { ...without(LEAVE, 'number'), kind: 'PAY_BEFORE', amount: '0' }]) {
      await call('post', '', body).expect(201);
      expect(inputs.add).toHaveBeenLastCalledWith(user, body);
    }
    await call('post', '', { ...ARREARS, reason: '  Raise  of October ' }).expect(201);
    expect(inputs.add).toHaveBeenLastCalledWith(user, { ...ARREARS, reason: 'Raise of October' });
    await call('delete', `/${ID}`).expect(200);
    expect(inputs.takeOut).toHaveBeenLastCalledWith(user, ID);
  });

  it('do not read what does not belong to the kind', async () => {
    await call('post', '', { ...ARREARS, number: 'x', componentId: 5, replaces: 'x' }).expect(201);
    await call('post', '', { ...DAYS, amount: 'x', componentId: 5, missedMonth: 5, paidBy: 5, consentReference: 5 }).expect(201);
    await call('post', '', { ...MISSED, amount: 'x', number: 'x', componentId: 5, replaces: 'x' }).expect(201);
    await call('post', '', { ...HELD, amount: 'x', number: 'x', componentId: 5, replaces: 'x', missedMonth: 5 }).expect(201);
  });

  it('name the field that is wrong, missing or not known', async () => {
    const REASON = 'Write why.';
    const AGAIN = 'Load the page again.';
    const AMOUNT = 'Type an amount above 0, such as 5000 or 5000.50.';
    const NUMBER = 'Type a number such as 1.5.';
    const TWO = 'Use at most two decimals, such as 7.25.';
    const CONSENT = "Type the reference of the inspector's written consent. Without it the company pays this share.";
    const cases: [object, string, string][] = [
      [without(BONUS, 'employeeId'), 'employeeId', 'Choose a person from the list.'],
      [{ ...BONUS, month: '2027' }, 'month', 'Choose a month like 2027-01.'],
      [{ ...BONUS, kind: 'FINE' }, 'kind', 'Choose from the list.'],
      [without(BONUS, 'kind'), 'kind', 'Choose from the list.'],
      [without(BONUS, 'componentId'), 'componentId', 'Choose an earning from the list.'],
      [{ ...BONUS, kind: 'DEDUCTION', componentId: 'x' }, 'componentId', 'Choose a deduction from the list.'],
      ...[undefined, '', '0', '0.00', '-5', '5,000', '1.005', '1e3', 5000, '1234567890', '1234567890123'].map((amount) => [{ ...BONUS, amount }, 'amount', AMOUNT] as [object, string, string]),
      ...[undefined, null, '', 'two', '-1', '1,5', '.5', 1.5].map((number) => [{ ...DAYS, number }, 'number', NUMBER] as [object, string, string]),
      ...['7.255', '0.001', '8.000'].map((number) => [{ ...DAYS, kind: 'HOURS', number }, 'number', TWO] as [object, string, string]),
      [without(DAYS, 'replaces'), 'replaces', AGAIN],
      [{ ...DAYS, replaces: 'x' }, 'replaces', AGAIN],
      ...[undefined, '  ', 5].map((reason) => [{ ...BONUS, reason }, 'reason', REASON] as [object, string, string]),
      [{ ...BONUS, reason: 'x'.repeat(501) }, 'reason', 'The reason can have at most 500 letters.'],
      [without(HELD, 'reason'), 'reason', REASON],
      [without(BONUS, 'key'), 'key', AGAIN],
      [{ ...without(ARREARS, 'amount'), kind: 'INCOME_TAX' }, 'amount', AMOUNT],
      ...[undefined, '2026', 5].map((missedMonth) => [{ ...MISSED, missedMonth }, 'missedMonth', 'Choose a month like 2027-01.'] as [object, string, string]),
      ...[undefined, null, 'BOTH'].map((paidBy) => [{ ...MISSED, paidBy }, 'paidBy', 'Say who pays the share of the employee.'] as [object, string, string]),
      ...[undefined, null, '  ', 5].map((consentReference) => [{ ...MISSED, consentReference }, 'consentReference', CONSENT] as [object, string, string]),
      [{ ...MISSED, consentReference: 'x'.repeat(201) }, 'consentReference', 'The reference can have at most 200 letters.'],
      [{ ...BONUS, runId: 'x' }, 'runId', AGAIN],
      [without(LEAVE, 'number'), 'number', NUMBER],
      [without(LEAVE, 'replaces'), 'replaces', AGAIN],
      [{ ...without(LEAVE, 'number'), kind: 'EARLIER_PAY', amount: '0' }, 'amount', AMOUNT],
      [{ ...without(LEAVE, 'number'), kind: 'PAY_BEFORE' }, 'amount', 'Type an amount, such as 18000. Type 0 when there was no pay.'],
      [{ ...BONUS, runs: ID }, 'runs', 'This field is not known here.'],
    ];
    for (const [body, field, text] of cases) expect([body, await wrong(call('post', '', body))]).toEqual([body, [field, text]]);
    for (const query of ['', '?month=2027', '?month=January']) expect(await wrong(call('get', query))).toEqual(['month', 'Choose a month like 2027-01.']);
    // Any other word could mean yes or no.
    for (const word of ['false', '1', '']) expect(await wrong(call('get', `?month=2027-01&ownerOnly=${word}`))).toEqual(['ownerOnly', 'Choose true, or leave it out.']);
    await call('delete', '/x').expect(400);
    expect(inputs.add).not.toHaveBeenCalled();
  });

  it('declare what they answer, field by field', () => {
    const { components, paths } = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const { schemas } = components as { schemas: Record<string, { properties: Record<string, object> }> };
    const fields = (name: string) => Object.keys(schemas[name].properties).sort();
    expect(fields('PayInputsDto')).toEqual(['daysFrom', 'month', 'people', 'run']);
    expect([fields('RunInputsDto'), fields('RunTypedDto'), fields('RunLeaveDto')]).toEqual([['months', 'people'], ['employeeId', 'inputs', 'leave', 'takes'], ['before', 'isAsked', 'left', 'months']]);
    expect(fields('InputPersonDto')).toEqual(['changedAfter', 'closed', 'collectOutside', 'employedDays', 'employee', 'inMonthlyRun', 'inputs', 'lastDay', 'maternity', 'mayType', 'missedPf', 'state', 'takes', 'withoutExtras']);
    expect(fields('PayInputDto')).toEqual(['amount', 'at', 'by', 'component', 'consentReference', 'id', 'kind', 'missedMonth', 'number', 'paidBy', 'reason', 'runId']);
    expect(fields('MissedPfDto')).toEqual(['company', 'employee', 'month']);
    const conflict = (path: string, method: 'get' | 'post' | 'delete') => (paths[`/api/v1/payroll/inputs${path}`][method]!.responses['409'] as { description: string }).description;
    // Taking something out does not ask whether the new payroll was started.
    const isNamed = (code: string) => [conflict('', 'get'), conflict('', 'post'), conflict('/{id}', 'delete')].map((text) => text.includes(code));
    expect([isNamed('NOT_STARTED'), isNamed('RUN_NOT_DRAFT'), isNamed('NOT_IN_RUN'), isNamed('CHANGED_MEANWHILE')]).toEqual([[true, true, false], [false, true, true], [false, true, true], [false, true, true]]);
  });
});
