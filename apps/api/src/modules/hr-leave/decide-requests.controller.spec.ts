import { type ExecutionContext, type INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { HrOffice } from '../../common/auth/hr-office.service';
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { DecideRequestsController } from './decide-requests.controller';
import { DecideRequestsService } from './decide-requests.service';

const id = (n = 0) => `7c0e6d2a-1111-4222-8333-${String(n).padStart(12, '0')}`;
const SEEN = { days: 1.5, unpaidDays: 0 };
const YES = { requests: [{ id: id(), seen: SEEN }, { id: id(1) }], decision: 'APPROVED' };
const signedIn: Record<string, unknown> = {};

/** Stands in for sign-in. */
@Injectable()
class SignInGuard {
  canActivate(context: ExecutionContext) {
    context.switchToHttp().getRequest().user = { id: 'u1', companyId: 'c1', role: 'OWNER', permissions: ['employee:write'], ...signedIn };
    return true;
  }
}

describe('deciding about requests over HTTP', () => {
  let app: INestApplication;
  const isEnabled = jest.fn();
  const decide = jest.fn();
  const send = (body: object) => request(app.getHttpServer()).post('/api/v1/hr-approvals/requests/decide').send(body);

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [DecideRequestsController],
      providers: [{ provide: DecideRequestsService, useValue: { decide } }, { provide: FeatureFlagsService, useValue: { isEnabled } }, HrOffice, { provide: APP_GUARD, useClass: SignInGuard }, { provide: APP_GUARD, useClass: PermissionsGuard }],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });
  beforeEach(() => {
    for (const key of Object.keys(signedIn)) delete signedIn[key];
    isEnabled.mockReset().mockResolvedValue(true);
    decide.mockReset().mockResolvedValue({ done: 2, results: [] });
  });
  afterAll(() => app.close());

  it('goes on as it was sent, the comment tidied', async () => {
    await send(YES).expect(201);
    expect(decide).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'u1' }), YES);
    await send({ requests: [{ id: id() }], decision: 'REJECTED', comment: '  We need \n you ' }).expect(201);
    expect(decide).toHaveBeenLastCalledWith(expect.anything(), { requests: [{ id: id() }], decision: 'REJECTED', comment: 'We need you' });
  });

  it('needs the right, attendance, and a signed-in person of HR', async () => {
    signedIn.permissions = ['employee:read'];
    await send(YES).expect(403);
    signedIn.permissions = ['employee:write'];
    signedIn.role = 'ADMIN';
    await send(YES).expect(403);
    delete signedIn.role;
    signedIn.apiKeyId = 'x';
    await send(YES).expect(403);
    delete signedIn.apiKeyId;
    isEnabled.mockResolvedValue(false);
    await send(YES).expect(403);
    expect(decide).not.toHaveBeenCalled();
  });

  it.each<[object, string]>([
    [{ ...YES, requests: undefined }, 'requests'], [{ ...YES, requests: [] }, 'requests'], [{ ...YES, requests: [{ id: id() }, { id: id() }] }, 'requests'], [{ ...YES, requests: Array.from({ length: 201 }, (_, n) => ({ id: id(n) })) }, 'requests'],
    [{ ...YES, requests: [{ id: 'x' }] }, 'id'], [{ ...YES, requests: [{ id: id(), seen: { days: 1 } }] }, 'unpaidDays'], [{ ...YES, requests: [{ id: id(), seen: { days: '1', unpaidDays: 0 } }] }, 'days'],
    [{ ...YES, decision: 'YES' }, 'decision'], [{ ...YES, comment: 'x'.repeat(501) }, 'comment'], [{ ...YES, more: 1 }, 'more'],
  ])('names the field that is wrong: %j', async (body, field) => {
    const { error } = (await send(body).expect(400)).body;
    expect([error.details.field, error.message]).toEqual([field, expect.stringMatching(/^[A-Z].*[.]$/)]);
    expect(decide).not.toHaveBeenCalled();
  });
});
