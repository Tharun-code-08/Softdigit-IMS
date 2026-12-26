import { type ExecutionContext, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { FeatureFlagsService } from '../../../common/workflow-engine/ops/feature-flags.service';
import { TrialController } from './trial.controller';
import { TrialService } from './trial.service';

const ID = '7c0e6d2a-1111-4222-8333-944444444444';

/** Stands in for sign-in. */
@Injectable()
class SignInGuard {
  canActivate(context: ExecutionContext) {
    context.switchToHttp().getRequest().user = { id: 'u1', companyId: 'c1', role: 'OWNER' };
    return true;
  }
}

describe('the address of a month on trial over HTTP', () => {
  let app: NestExpressApplication;
  const isEnabled = jest.fn();
  const workOut = jest.fn();
  const send = (body: object) => request(app.getHttpServer()).post('/api/v1/payroll/trial').send(body);
  const hours = { employeeId: ID, kind: 'HOURS', number: '176' };
  const ASKED = { month: '2026-12', numbers: [hours] };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [TrialController],
      providers: [{ provide: FeatureFlagsService, useValue: { isEnabled } }, { provide: TrialService, useValue: { workOut } }, { provide: APP_GUARD, useClass: SignInGuard }],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    app.setGlobalPrefix('api/v1');
    // As in main.ts.
    app.useBodyParser('json', { limit: '2mb' });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });
  beforeEach(() => {
    isEnabled.mockReset().mockResolvedValue(true);
    workOut.mockReset().mockResolvedValue({ month: '2026-12' });
  });
  afterAll(() => app.close());

  it('hands on what is sent, answers 200, and nothing keeps the answer', async () => {
    for (const body of [ASKED, { ...ASKED, numbers: [] }]) {
      const { headers } = await send(body).expect(200);
      expect(headers['cache-control']).toBe('no-store');
      expect(workOut).toHaveBeenLastCalledWith(expect.objectContaining({ companyId: 'c1' }), body);
    }
  });

  it('is closed while the new payroll is switched off', async () => {
    isEnabled.mockResolvedValue(false);
    expect((await send(ASKED).expect(403)).body.error).toMatchObject({ code: 'PAYROLL_OFF' });
  });

  it('names the field that is wrong, and an entry of the list by the list or by its own field', async () => {
    const AGAIN = 'Load the page again.';
    const cases: [object, string, string][] = [
      [{ numbers: [] }, 'month', 'Choose a month like 2027-01.'],
      [{ ...ASKED, month: '2026' }, 'month', 'Choose a month like 2027-01.'],
      [{ month: '2026-12' }, 'numbers', AGAIN],
      [{ ...ASKED, numbers: Array(2_501).fill(hours) }, 'numbers', AGAIN],
      [{ ...ASKED, numbers: [{ ...hours, employeeId: 'x' }] }, 'employeeId', AGAIN],
      [{ ...ASKED, numbers: [{ ...hours, kind: 'EARNING' }] }, 'kind', AGAIN],
      [{ ...ASKED, numbers: [{ ...hours, number: 176 }] }, 'number', 'Type a number such as 1.5.'],
      [{ ...ASKED, numbers: [{ ...hours, number: '7.255' }] }, 'number', 'Use at most two decimals, such as 7.25.'],
      [{ ...ASKED, numbers: [{ ...hours, amount: '5' }] }, 'amount', 'This field is not known here.'],
      [{ ...ASKED, runId: ID }, 'runId', 'This field is not known here.'],
    ];
    for (const [body, field, text] of cases) {
      const { error } = (await send(body).expect(400)).body;
      expect([error.details.field, error.message]).toEqual([field, text]);
    }
    expect(workOut).not.toHaveBeenCalled();
  });

  it('declares what it answers, field by field', () => {
    const { components } = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const { schemas } = components as { schemas: Record<string, { properties: Record<string, object> }> };
    const fields = (name: string) => Object.keys(schemas[name].properties).sort();
    expect(fields('TrialDto')).toEqual(['employer', 'hasRun', 'month', 'notes', 'ownerOnlyCount', 'people', 'totals']);
    expect(fields('TrialPersonDto')).toEqual(['before', 'causes', 'difference', 'employedDays', 'employee', 'now', 'said', 'takes']);
    expect(fields('TrialEmployerDto')).toEqual(['esi', 'insurance', 'missedPf', 'pension', 'pf', 'pfAdmin', 'total']);
  });
});
