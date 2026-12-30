import { type ExecutionContext, type INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { RunPaymentsController } from './run-payments.controller';
import { RunPaymentsService } from './run-payments.service';

const [ID, OTHER, FILE] = ['4', '5', '6'].map((last) => `7c0e6d2a-1111-4222-8333-94444444444${last}`);

/** Stands in for sign-in. */
@Injectable()
class SignInGuard {
  canActivate(context: ExecutionContext) {
    context.switchToHttp().getRequest().user = { id: 'u1', companyId: 'c1', role: 'OWNER' };
    return true;
  }
}

const PAID = { ids: [ID, OTHER], how: 'BANK', date: '2027-02-04', reference: 'N1', fileId: FILE, notPaidBy: [], expectedTotal: '16598.00' };
const MADE = { format: 'xlsx', no: 1, payments: [{ id: ID, bankAccountId: OTHER }], notPaidBy: [FILE], expectedTotal: '9000.00' };

describe('the addresses of the payments of a run over HTTP', () => {
  let app: INestApplication;
  const payments = { of: jest.fn(), record: jest.fn(), makeFile: jest.fn(), hold: jest.fn(), release: jest.fn(), undo: jest.fn() };
  const post = (path: string, body: object) => request(app.getHttpServer()).post(`/api/v1/payroll/${path}`).send(body);
  const wrong = async (sent: request.Test) => {
    const { error } = (await sent.expect(400)).body;
    return [error.details.field, error.message];
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [RunPaymentsController], providers: [{ provide: RunPaymentsService, useValue: payments }, { provide: APP_GUARD, useClass: SignInGuard }],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    // As in main.ts.
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });
  beforeEach(() => { for (const mock of Object.values(payments)) mock.mockReset().mockResolvedValue({ ok: true }); });
  afterAll(() => app.close());

  it('hand on what is sent', async () => {
    const user = expect.objectContaining({ companyId: 'c1' });
    for (const body of [PAID, { ...PAID, fileId: null, how: 'UPI', notPaidBy: [FILE] }, { ...PAID, fileId: null, how: 'CASH', reference: null }]) {
      payments.record.mockResolvedValue({ ok: true, released: 2 });
      expect((await post(`runs/${ID}/payments`, body).expect(200)).body).toEqual({ ok: true, released: 2 });
      expect(payments.record).toHaveBeenLastCalledWith(user, ID, body);
    }
    await post(`payments/${ID}/hold`, { reason: '  Keys  not back ', notPaidBy: [FILE] }).expect(200);
    expect(payments.hold).toHaveBeenLastCalledWith(user, ID, { reason: 'Keys not back', notPaidBy: [FILE] });
    await post(`payments/${ID}/release`, { reason: 'Back' }).expect(200);
    expect(payments.release).toHaveBeenLastCalledWith(user, ID, { reason: 'Back' });
    await post(`payments/${ID}/undo`, { as: 'MISTAKE', date: '2027-02-05', reason: 'x' }).expect(200);
    expect(payments.undo).toHaveBeenLastCalledWith(user, ID, { as: 'MISTAKE', date: '2027-02-05', reason: 'x' });
  });

  it('a file has its name and is kept by nobody on the way', async () => {
    payments.makeFile.mockResolvedValue({ name: 'salaries-2027-01-file-1.xlsx', type: 'text/csv; charset=utf-8', content: Buffer.from('a,b') });
    const { headers, text } = await post(`runs/${ID}/payment-file`, MADE).expect(200);
    expect(payments.makeFile).toHaveBeenLastCalledWith(expect.anything(), ID, MADE);
    expect([headers['content-disposition'], headers['cache-control'], text]).toEqual(['attachment; filename="salaries-2027-01-file-1.xlsx"', 'no-store', 'a,b']);
    expect((await request(app.getHttpServer()).get(`/api/v1/payroll/runs/${ID}/payments`).expect(200)).headers['cache-control']).toBe('no-store');
  });

  it('name the field that is wrong, missing or not known', async () => {
    const AGAIN = 'Load the page again.';
    const cases: [string, object, string, string][] = [
      ['payments', { ...PAID, ids: [] }, 'ids', 'Choose who was paid.'], ['payments', { ...PAID, ids: [ID, ID.toUpperCase()] }, 'ids', AGAIN], ['payments', { ...PAID, ids: ['x'] }, 'ids', AGAIN],
      ['payments', { ...PAID, how: 'CARD' }, 'how', 'Choose how it was paid.'], ['payments', { ...PAID, date: '2027-02-30' }, 'date', 'Choose a day like 2027-02-05.'],
      ['payments', { ...PAID, reference: undefined }, 'reference', AGAIN], ['payments', { ...PAID, reference: 'x'.repeat(101) }, 'reference', 'The reference can have at most 100 letters.'],
      ['payments', { ...PAID, fileId: undefined }, 'fileId', AGAIN], ['payments', { ...PAID, notPaidBy: undefined }, 'notPaidBy', AGAIN], ['payments', { ...PAID, notPaidBy: ['x'] }, 'notPaidBy', AGAIN],
      ['payments', { ...PAID, expectedTotal: 16598 }, 'expectedTotal', AGAIN], ['payments', { ...PAID, runId: ID }, 'runId', 'This field is not known here.'],
      ['payment-file', { ...MADE, format: 'pdf' }, 'format', 'Choose from the list.'], ['payment-file', { ...MADE, no: 0 }, 'no', AGAIN], ['payment-file', { ...MADE, no: '1' }, 'no', AGAIN],
      ['payment-file', { ...MADE, payments: [] }, 'payments', 'Choose who stands in the file.'], ['payment-file', { ...MADE, payments: [...MADE.payments, ...MADE.payments] }, 'payments', AGAIN],
      ['payment-file', { ...MADE, payments: [{ id: ID }] }, 'bankAccountId', AGAIN],
    ];
    for (const [path, body, field, text] of cases) expect([path, body, await wrong(post(`runs/${ID}/${path}`, body))]).toEqual([path, body, [field, text]]);
    expect(await wrong(post(`payments/${ID}/hold`, { reason: '  ', notPaidBy: [] }))).toEqual(['reason', 'Write why.']);
    expect(await wrong(post(`payments/${ID}/undo`, { as: 'LOST', date: '2027-02-05', reason: 'x' }))).toEqual(['as', 'Choose from the list.']);
    await post('payments/x/hold', { reason: 'x', notPaidBy: [] }).expect(400);
    for (const mock of Object.values(payments)) expect(mock).not.toHaveBeenCalled();
  });

  it('declare what the pages read, field by field', () => {
    const { components } = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const { schemas } = components as { schemas: Record<string, { properties: Record<string, object> }> };
    const fields = (name: string) => Object.keys(schemas[name].properties).sort();
    expect(fields('RunPaymentsDto')).toEqual(['files', 'made', 'mayMakeFile', 'mayRecord', 'paid', 'payDue', 'payments', 'payslipsLeft', 'seesAccounts', 'total', 'withOwner']);
    expect(fields('PaymentFileDto')).toEqual(['at', 'by', 'format', 'gone', 'id', 'no', 'own', 'people', 'total']);
    expect(fields('RunPaymentDto')).toEqual([
      'account', 'accountNow', 'amount', 'bank', 'employee', 'fileId', 'givesPayslip', 'how', 'id', 'inBooks', 'inFiles', 'isHidden', 'isOwn', 'mayChange', 'mayPutInFile', 'other', 'paidOn', 'problem', 'reason', 'reference', 'state', 'undoneOn', 'upi',
    ]);
  });
});
