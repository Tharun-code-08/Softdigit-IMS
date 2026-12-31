import { type ExecutionContext, type INestApplication, Injectable, Controller, Get, Post, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { signInEnded } from '../../common/auth/hr-app-refusals';
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { AppVersionGuard } from '../../common/guards/app-version.guard';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { StaffJoinService } from '../auth/staff-join.service';
import { PlatformReleasesService } from '../platform-notifications/platform-releases.service';
import { FaceStates } from '../hr-face/face-state.service';
import { HrPushSwitch } from '../hr-messages/hr-push-switch.service';
import { MyNoticeService } from '../hr-notice/my-notice.service';
import { StaffPhonesService } from '../staff-logins/staff-phones.service';
import { HrAppController } from './hr-app.controller';
import { HrAppService } from './hr-app.service';

const DEVICE = 'device-12345678';
const HR_APP = { 'X-Client': 'hr-app', 'X-Device-Id': DEVICE };
const signedIn = { id: 'u1', role: 'OWNER', companyId: 'c1', appDeviceId: DEVICE as string | undefined, workEndedAt: undefined as Date | undefined, sendsUntil: undefined as Date | undefined };

/** Stands in for sign-in: no bearer, no user. */
@Injectable()
class SignInGuard {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    if (!req.headers.authorization) throw new UnauthorizedException();
    req.user = { ...signedIn };
    return true;
  }
}

@Controller('auth')
class SignOutController {
  @Post('mobile/logout') out() { return { ok: true }; }
  @Get('me') me() { return { ok: true }; }
}

describe('the start address over HTTP', () => {
  let app: INestApplication;
  const settings: Record<string, string | undefined> = {};
  const employee = { id: 'e1', employeeCode: 'EMP-1', name: 'Priya Raman', designation: null, joiningDate: null, department: null, shop: null };
  const prisma = {
    employee: { findFirst: jest.fn().mockResolvedValue(employee), count: jest.fn().mockResolvedValue(0) },
    user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'Priya Raman', phoneE164: '+919876543210', memberships: [{ companyId: 'c1', company: { companyName: 'Rao Stores' } }] }) },
    tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const phones = { seen: jest.fn() };
  const start = (headers: Record<string, string> = {}) => request(app.getHttpServer()).get('/api/v1/hr-app/start').set({ Authorization: 'Bearer x', ...HR_APP, ...headers });

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [HrAppController, SignOutController],
      providers: [
        HrAppService,
        { provide: PrismaService, useValue: prisma },
        { provide: ConfigService, useValue: { get: (key: string) => settings[key] } },
        { provide: StaffJoinService, useValue: { invitationsFor: async () => [] } },
        { provide: StaffPhonesService, useValue: phones },
        { provide: FeatureFlagsService, useValue: { isEnabled: async () => false } },
        { provide: MyNoticeService, useValue: { onStart: async () => null } },
        { provide: HrPushSwitch, useValue: { isOnIn: async () => false } },
        { provide: FaceStates, useValue: { of: async () => null } },
        // The other phone app's rules, which AppVersionGuard reads too: none set here.
        { provide: PlatformReleasesService, useValue: { phoneRules: async () => ({ min: { android: null, ios: null, desktop: null }, switches: {} }) } },
        // In the order of app.module.ts.
        { provide: APP_GUARD, useClass: AppVersionGuard },
        { provide: APP_GUARD, useClass: SignInGuard },
      ],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });

  beforeEach(() => {
    settings.HR_APP_MIN_VERSION = undefined;
    signedIn.appDeviceId = DEVICE;
    phones.seen.mockReset().mockResolvedValue('APPROVED');
  });

  afterAll(() => app.close());

  it('answers and notes the phone of the access token; nothing may keep the answer', async () => {
    settings.HR_APP_MIN_VERSION = '1.0.0';
    const res = await start({ 'X-Device-Name': 'Pixel%208', 'X-App-Version': '1.4.0' }).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toMatchObject({ app: { minVersion: '1.0.0' }, person: { phone: '+91 ••••• •3210' }, employee: { id: 'e1', department: null, shop: null, joiningDate: null }, phone: { state: 'APPROVED' } });
    expect(phones.seen).toHaveBeenCalledWith({ companyId: 'c1', employeeId: 'e1', userId: 'u1' }, { deviceId: DEVICE, name: 'Pixel 8', appVersion: '1.4.0' });
  });

  it('says whether the access has ended, and until when the phone may send', async () => {
    const DAY = 24 * 3600_000;
    const access = async (workEndedAt?: Date) => {
      Object.assign(signedIn, { workEndedAt, sendsUntil: workEndedAt && new Date(workEndedAt.getTime() + 2 * DAY) });
      return (await start().expect(200)).body.access;
    };
    expect(await access()).toEqual({ state: 'OPEN', sendUntil: null });
    // The last day is still to come.
    expect(await access(new Date(Date.now() + DAY))).toEqual({ state: 'OPEN', sendUntil: null });
    expect(await access(new Date(Date.now() - DAY))).toEqual({ state: 'ENDED', sendUntil: signedIn.sendsUntil!.toISOString() });
    await access();
  });

  it('is only for the HR app, on the phone the access token was given to', async () => {
    await start({ 'X-Client': 'mobile-app' }).expect(400);
    await start({ Origin: 'https://app.example.com' }).expect(400);
    await start({ 'X-Device-Id': 'device-87654321' }).expect(400);
    signedIn.appDeviceId = undefined;
    await start().expect(400);
    expect(phones.seen).not.toHaveBeenCalled();
  });

  it('a phone that was signed out gets the code and nothing else', async () => {
    phones.seen.mockRejectedValue(signInEnded('PHONE_SIGNED_OUT'));
    const res = await start().expect(401);
    expect(res.body).toMatchObject({ success: false, error: { code: 'PHONE_SIGNED_OUT', message: expect.any(String) } });
    expect(res.text).not.toContain('Priya');
  });

  it('a login taken off the employee a moment ago has neither employee nor phone', async () => {
    phones.seen.mockResolvedValue(null);
    expect((await start().expect(200)).body).toMatchObject({ employee: null, phone: null });
  });

  it('an app that is too old hears it before anything about its sign-in, but can still sign out', async () => {
    settings.HR_APP_MIN_VERSION = '1.2.0';
    const old = { ...HR_APP, 'X-App-Version': '1.1.0' };
    const res = await request(app.getHttpServer()).get('/api/v1/auth/me').set(old).expect(426);
    expect(res.body.error).toMatchObject({ code: 'APP_TOO_OLD', details: { minVersion: '1.2.0' } });
    await request(app.getHttpServer()).post('/api/v1/auth/mobile/logout').set({ ...old, Authorization: 'Bearer x' }).expect(201);
    await request(app.getHttpServer()).get('/api/v1/auth/me').set({ ...old, 'X-Client': 'mobile-app', Authorization: 'Bearer x' }).expect(200);
    await request(app.getHttpServer()).get('/api/v1/auth/me').set({ ...old, Origin: 'https://app.example.com', Authorization: 'Bearer x' }).expect(200);
  });

  it('declares its answer field by field', () => {
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const schemas = document.components!.schemas as Record<string, { properties: Record<string, unknown>; required?: string[] }>;
    const fields = (name: string) => Object.keys(schemas[name].properties);
    expect(document.paths['/api/v1/hr-app/start'].get!.responses['200']).toMatchObject({ content: { 'application/json': { schema: { $ref: '#/components/schemas/HrAppStartAnswerDto' } } } });
    expect(fields('HrAppStartDto')).toEqual(['serverTime', 'app', 'person', 'company', 'access', 'companies', 'invitations', 'employee', 'phone', 'hrContact', 'parts', 'approvals', 'notice', 'face']);
    expect(fields('StartEmployeeDto')).toEqual(['id', 'code', 'name', 'designation', 'department', 'shop', 'joiningDate', 'leads']);
    expect(schemas.HrAppStartDto.properties.employee).toMatchObject({ nullable: true });
    expect(fields('StartHrContactDto')).toEqual(['name']);
  });
});
