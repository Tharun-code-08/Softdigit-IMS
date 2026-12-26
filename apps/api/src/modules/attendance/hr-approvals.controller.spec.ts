import { type ExecutionContext, type INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { HrOffice } from '../../common/auth/hr-office.service';
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { ApprovalsController } from './approvals.controller';
import { ApprovalsService } from './approvals.service';
import { AttendanceChangesService } from './attendance-changes.service';

const ID = '7c0e6d2a-1111-4222-8333-944444444444';
const OTHER = '7c0e6d2a-1111-4222-8333-955555555555';
const signedIn: Record<string, unknown> = {};

/** Stands in for sign-in. */
@Injectable()
class SignInGuard {
  canActivate(context: ExecutionContext) {
    context.switchToHttp().getRequest().user = { id: 'u1', companyId: 'c1', role: 'OWNER', permissions: ['employee:read', 'employee:write'], ...signedIn };
    return true;
  }
}

const DECIDE = { ids: [ID, OTHER], decision: 'REJECTED', comment: 'The shop closed at 6' };
const ids = (count: number) => Array.from({ length: count }, (_, n) => `7c0e6d2a-1111-4222-8333-${String(n).padStart(12, '0')}`);

describe('the addresses of approvals over HTTP', () => {
  let app: INestApplication;
  const isEnabled = jest.fn();
  const approvals = { list: jest.fn(), counts: jest.fn() };
  const changes = { decideRequests: jest.fn() };
  const mocks: jest.Mock[] = [approvals.list, approvals.counts, changes.decideRequests];
  const get = (path = '') => request(app.getHttpServer()).get(`/api/v1/hr-approvals${path}`);
  const decide = (body?: unknown) => request(app.getHttpServer()).post('/api/v1/hr-approvals/corrections/decide').send(body as object);
  const caller = expect.objectContaining({ id: 'u1' });
  const everything = async () => [(await get()).status, (await get('/counts')).status, (await decide(DECIDE)).status];
  const calls = () => mocks.reduce((sum, mock) => sum + mock.mock.calls.length, 0);

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ApprovalsController],
      providers: [
        { provide: FeatureFlagsService, useValue: { isEnabled } },
        HrOffice,
        { provide: ApprovalsService, useValue: approvals },
        { provide: AttendanceChangesService, useValue: changes },
        { provide: APP_GUARD, useClass: SignInGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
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
    for (const mock of mocks) mock.mockReset().mockResolvedValue({ ok: true });
  });

  afterAll(() => app.close());

  it('need the right to change people, also for reading', async () => {
    signedIn.permissions = ['employee:read', 'attendance:private', 'payroll:manage'];
    expect(await everything()).toEqual([403, 403, 403]);
    expect(calls()).toBe(0);
  });

  it('are closed while attendance is off', async () => {
    isEnabled.mockResolvedValue(false);
    expect(await everything()).toEqual([403, 403, 403]);
    expect(calls()).toBe(0);
  });

  it.each(['apiKeyId', 'supportSessionId'])('decide nothing with %s', async (kind) => {
    signedIn[kind] = 'x';
    expect(await everything()).toEqual([200, 200, 403]);
    expect(changes.decideRequests).not.toHaveBeenCalled();
  });

  it('what is asked for goes on as it was sent', async () => {
    await get().expect(200);
    expect(approvals.list).toHaveBeenLastCalledWith(caller, {});
    const cursors = [`2026-12-24T14:30:00.000Z|CORRECTION|${ID}`, `2026-12-24T14:30:00.000Z|CHECK_OUT|${ID}:2026-12-24`, `2027-01-17T14:30:00.000Z|EXTRA_TIME|${ID}:2027-01-16:WEEK`, `2027-01-17T14:30:00.000Z|HOLIDAY_WORK|${ID}:2027-01-16:HOLIDAY`];
    for (const cursor of cursors) {
      await get(`?tab=DECIDED&kind=CHECK_OUT&shopId=none&take=5&cursor=${encodeURIComponent(cursor)}`).expect(200);
      expect(approvals.list).toHaveBeenLastCalledWith(caller, { tab: 'DECIDED', kind: 'CHECK_OUT', shopId: 'none', take: 5, cursor });
    }
    await get(`/counts?shopId=${ID}`).expect(200);
    expect(approvals.counts).toHaveBeenLastCalledWith(caller, { shopId: ID });
    await get('?forOwner=true&kind=NOTICE').expect(200);
    expect(approvals.list).toHaveBeenLastCalledWith(caller, { forOwner: 'true', kind: 'NOTICE' });
  });

  it('a decision goes on as it was sent, the comment tidied; up to 200 at once', async () => {
    await decide({ ...DECIDE, comment: '  The shop \n closed at 6 ' }).expect(201);
    expect(changes.decideRequests).toHaveBeenLastCalledWith(caller, DECIDE);
    const yes = { ids: ids(200), decision: 'APPROVED' };
    await decide(yes).expect(201);
    expect(changes.decideRequests).toHaveBeenLastCalledWith(caller, yes);
  });

  it('name the field that is wrong, in a sentence', async () => {
    const bad: [unknown, string][] = [
      [{ ...DECIDE, ids: undefined }, 'ids'], [{ ...DECIDE, ids: [] }, 'ids'], [{ ...DECIDE, ids: ids(201) }, 'ids'], [{ ...DECIDE, ids: [ID, ID] }, 'ids'], [{ ...DECIDE, ids: ['x'] }, 'ids'], [{ ...DECIDE, ids: ID }, 'ids'],
      [{ ...DECIDE, decision: undefined }, 'decision'], [{ ...DECIDE, decision: 'ACCEPTED' }, 'decision'], [{ ...DECIDE, comment: 'x'.repeat(501) }, 'comment'], [{ ...DECIDE, comment: 5 }, 'comment'], [{ ...DECIDE, by: ID }, 'by'],
    ];
    for (const [body, field] of bad) {
      const { status, body: answer } = await decide(body);
      expect([JSON.stringify(body).slice(0, 120), status, answer.error?.details?.field]).toEqual([JSON.stringify(body).slice(0, 120), 400, field]);
      expect(answer.error.message).toMatch(/^[A-Z].*[.]$/);
    }
    const cursor = (text: string) => `?cursor=${encodeURIComponent(text)}`;
    const badQueries: [string, string][] = [
      ['?tab=ALL', 'tab'], ['?kind=PERMISSION', 'kind'], ['?shopId=x', 'shopId'], ['?forOwner=yes', 'forOwner'], ['/counts?forOwner=1', 'forOwner'], ['?take=0', 'take'], ['?take=101', 'take'], ['?take=many', 'take'], ['?search=a', 'search'], ['/counts?shopId=x', 'shopId'], ['/counts?kind=DAY', 'kind'],
      [cursor('x'), 'cursor'], [cursor(`2026-13-24T14:30:00.000Z|DAY|${ID}`), 'cursor'], [cursor('2026-12-24T14:30:00.000Z|DAY|1'), 'cursor'], [cursor(`2026-12-24T14:30:00.000Z|DAY|${ID}:2026-12-24|x`), 'cursor'], [cursor(`2026-12-24T14:30:00.000Z|EXTRA_TIME|${ID}:2026-12-24:NIGHT`), 'cursor'], [cursor(`2026-12-24T14:30:00.000Z|EXTRA_TIME|${ID}:WEEK`), 'cursor'],
    ];
    for (const [path, field] of badQueries) {
      const { error } = (await get(path).expect(400)).body;
      expect([path, error.details?.field]).toEqual([path, field]);
      expect(error.message).toMatch(/^[A-Z].*[.]$/);
    }
    expect(calls()).toBe(0);
  });

  it('both tabs are described', () => {
    type Content = { content: Record<string, { schema: { oneOf: { $ref: string }[] } }> };
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const { oneOf } = Object.values((document.paths['/api/v1/hr-approvals'].get!.responses[200] as Content).content)[0].schema;
    const names = oneOf.map(({ $ref }) => $ref.split('/').at(-1)!);
    expect(names).toEqual(['ApprovalsAnswerDto', 'DecidedAnswerDto']);
    expect(Object.keys(document.components!.schemas!)).toEqual(expect.arrayContaining([...names, 'ApprovalDto', 'DecidedDto', 'ApprovalCountsDto', 'DecideRequestsDto']));
  });
});
