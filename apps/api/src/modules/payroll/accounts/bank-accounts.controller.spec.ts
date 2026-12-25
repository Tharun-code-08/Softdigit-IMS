import { type ExecutionContext, type INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { FeatureFlagsService } from '../../../common/workflow-engine/ops/feature-flags.service';
import { BankAccountsController } from './bank-accounts.controller';
import { BankAccountsService } from './bank-accounts.service';

const ID = '7c0e6d2a-1111-4222-8333-944444444444';
const LINE = '7c0e6d2a-2222-4222-8333-944444444444';
const signedIn: Record<string, unknown> = {};

/** Stands in for sign-in. */
@Injectable()
class SignInGuard {
  canActivate(context: ExecutionContext) {
    context.switchToHttp().getRequest().user = { id: 'u1', companyId: 'c1', role: 'OWNER', ...signedIn };
    return true;
  }
}

const BANK = { way: 'BANK', from: '2027-02-01', holder: 'Asha Raman', account: '500011112222', ifsc: 'HDFC0000123', version: 3 };
const UPI = { way: 'UPI', from: '2027-02-01', upi: 'asha@bank', version: 3 };
const without = (body: object, field: string) => Object.fromEntries(Object.entries(body).filter(([key]) => key !== field));

describe('the addresses of bank accounts over HTTP', () => {
  let app: INestApplication;
  const isEnabled = jest.fn();
  const accounts = { of: jest.fn(), add: jest.fn(), takeBack: jest.fn() };
  const call = (method: 'get' | 'post' | 'delete', path = '', body?: object) => request(app.getHttpServer())[method](`/api/v1/payroll/employees/${ID}/bank-accounts${path}`).send(body);
  const changes = () => [call('post', '', BANK), call('delete', `/${LINE}?version=3`)];
  const field = async (sent: request.Test) => {
    const { error } = (await sent.expect(400)).body;
    expect(error).toMatchObject({ code: 'BAD_REQUEST', message: expect.stringMatching(/^[A-Z].*\.$/) });
    return error.details.field;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [BankAccountsController],
      providers: [{ provide: FeatureFlagsService, useValue: { isEnabled } }, { provide: BankAccountsService, useValue: accounts }, { provide: APP_GUARD, useClass: SignInGuard }],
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
    for (const mock of Object.values(accounts)) mock.mockReset().mockResolvedValue({ version: 4 });
  });
  afterAll(() => app.close());

  it('are closed while the new payroll is switched off', async () => {
    isEnabled.mockResolvedValue(false);
    for (const sent of [call('get'), ...changes()]) expect((await sent.expect(403)).body.error).toMatchObject({ code: 'PAYROLL_OFF' });
  });

  it('are only read with an API key and through support access', async () => {
    for (const kind of ['apiKeyId', 'supportSessionId']) {
      signedIn[kind] = 'x';
      await call('get').expect(200);
      for (const sent of changes()) await sent.expect(403);
      delete signedIn[kind];
    }
    for (const mock of [accounts.add, accounts.takeBack]) expect(mock).not.toHaveBeenCalled();
  });

  it('hand on what is sent, a number without spaces and an IFSC code in capitals', async () => {
    const user = expect.objectContaining({ companyId: 'c1' });
    await call('get').expect(200);
    expect(accounts.of).toHaveBeenLastCalledWith(user, ID);
    await call('post', '', { ...BANK, holder: ' Asha  Raman ', account: '5000 1111 2222', ifsc: 'hdfc0000123' }).expect(200);
    expect(accounts.add).toHaveBeenLastCalledWith(user, ID, BANK);
    for (const body of [UPI, { ...UPI, upi: null }, { ...BANK, holder: null, account: null, ifsc: null }]) {
      await call('post', '', body).expect(200);
      expect(accounts.add).toHaveBeenLastCalledWith(user, ID, body);
    }
    await call('delete', `/${LINE}?version=3`).expect(200);
    expect(accounts.takeBack).toHaveBeenLastCalledWith(user, ID, LINE, 3);
  });

  it('name the field that is wrong, missing or not known', async () => {
    for (const body of [BANK, UPI]) {
      for (const key of Object.keys(body)) expect(await field(call('post', '', without(body, key)))).toBe(key);
      expect(await field(call('post', '', { ...body, reason: 'x' }))).toBe('reason');
    }
    const wrong: [object, object[]][] = [
      [BANK, [
        { way: 'CASH' }, { from: '2027-02-30' }, { holder: '  ' }, { holder: 5 }, { holder: 'x'.repeat(151) }, { account: '' }, { account: '•••• 2222' }, { account: '123' }, { account: 500011112222 },
        { ifsc: 'HDFC1000123' }, { ifsc: 'HDFC000012' }, { version: '3' }, { version: null },
      ]],
      [UPI, [{ upi: 'asha' }, { upi: 'asha@' }, { upi: '' }, { upi: `${'a'.repeat(46)}@bank` }]],
    ];
    for (const [body, all] of wrong) for (const more of all) expect([more, await field(call('post', '', { ...body, ...more }))]).toEqual([more, Object.keys(more)[0]]);
    for (const query of ['', '?version=x', '?version=-1']) expect(await field(call('delete', `/${LINE}${query}`))).toBe('version');
    await call('delete', '/x?version=3').expect(400);
  });

  it('ask for the name when it is missing or no text, and speak of its length only when it is too long', async () => {
    const said = async (holder: unknown) => (await call('post', '', { ...BANK, holder }).expect(400)).body.error.message;
    for (const holder of [undefined, 5, '', ['Asha']]) expect(await said(holder)).toBe('Type the name on the account.');
    expect(await said('x'.repeat(151))).toBe('The name can have at most 150 letters.');
  });

  it('never answer a wrong number', async () => {
    const { text } = await call('post', '', { ...BANK, account: '5000.1111.2222' }).expect(400);
    expect(text).toContain('Account number: type the full number, 4 to 30 letters and digits.');
    expect(text).not.toMatch(/5000|1111/);
  });
});
