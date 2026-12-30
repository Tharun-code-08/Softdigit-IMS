import { type ExecutionContext, type INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import request = require('supertest');
import { HrOffice } from '../../common/auth/hr-office.service';
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { AttendanceChangesService } from './attendance-changes.service';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { CheckInRulesController } from './check-in-rules.controller';
import { CheckInRulesService } from './check-in-rules.service';
import { MyAttendanceController } from './my-attendance.controller';
import { MyAttendanceService } from './my-attendance.service';
import { MyCorrectionsController } from './my-corrections.controller';
import { MyCorrectionsService } from './my-corrections.service';
import { OpenPunchService } from './open-punch.service';
import { PunchPhotosService } from './punch-photos.service';
import { PunchesController } from './punches.controller';
import { PunchesService } from './punches.service';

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

const LOCATION = { latitude: 13.0827, longitude: 80.2707, accuracy: 12.5, ageSeconds: 3, mock: false };
const PUNCH = { key: ID, kind: 'IN', secondsAgo: 4.2, timeSure: true, phoneTime: '2026-12-24T08:58:03.120+05:30', location: LOCATION, noLocation: null, photo: true };
const RULE = { way: 'PHONE', shopIds: [ID], outside: false, from: '2027-01-04', reason: 'Field staff' };
const ASKED = { key: ID, date: '2026-12-24', checkIn: '09:02', checkOut: '19:05', reason: 'The phone was empty' };
const without = (body: object, field: string) => Object.fromEntries(Object.entries(body).filter(([key]) => key !== field));

describe('the addresses of attendance over HTTP', () => {
  let app: INestApplication;
  const isEnabled = jest.fn();
  const punches = { receive: jest.fn() };
  const photos = { receive: jest.fn() };
  const attendance = { now: jest.fn(), days: jest.fn() };
  const corrections = { list: jest.fn(), ask: jest.fn(), cancel: jest.fn() };
  const rules = { of: jest.fn(), set: jest.fn(), takeBack: jest.fn() };
  const call = (method: 'get' | 'post' | 'delete', path: string, body?: unknown) => request(app.getHttpServer())[method](`/api/v1/${path}`).send(body as object);

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AttendanceController, CheckInRulesController, PunchesController, MyAttendanceController, MyCorrectionsController],
      providers: [
        { provide: FeatureFlagsService, useValue: { isEnabled } },
        HrOffice,
        { provide: CheckInRulesService, useValue: rules },
        { provide: PunchesService, useValue: punches },
        { provide: PunchPhotosService, useValue: photos },
        { provide: MyAttendanceService, useValue: attendance },
        { provide: MyCorrectionsService, useValue: corrections },
        ...[AttendanceService, AttendanceChangesService, OpenPunchService].map((provide) => ({ provide, useValue: {} })),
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
    for (const mock of [punches, photos, attendance, corrections, rules].flatMap((service) => Object.values(service))) mock.mockReset().mockResolvedValue({ ok: true });
  });

  afterAll(() => app.close());

  describe('a check-in', () => {
    const taken = async (body: object) => {
      await call('post', 'hr/me/punches', body).expect(201);
      return punches.receive.mock.lastCall![2];
    };

    it('goes on as it was sent, also while the switch is off: the service checks that in its own order', async () => {
      isEnabled.mockResolvedValue(false);
      expect(await taken(PUNCH)).toEqual(PUNCH);
      const noLocation = { ...PUNCH, kind: 'OUT', location: null, noLocation: 'TIMEOUT', photo: false, phoneTime: '1970-01-01T00:00:00.000Z' };
      expect(await taken(noLocation)).toEqual(noLocation);
      expect(await taken({ ...PUNCH, location: { ...LOCATION, accuracy: 0, ageSeconds: -86_400 } })).toMatchObject({ location: { ageSeconds: -86_400 } });
    });

    it('leaves out what this server does not know: an app can be newer than it', async () => {
      expect(await taken({ ...PUNCH, employeeId: ID, location: { ...LOCATION, altitude: 5 } })).toEqual(PUNCH);
    });

    it('takes any number of seconds while the time is not sure, and 0 or more while it is', async () => {
      for (const secondsAgo of [50 * 365 * 86_400, -0.001, -1e12, 0]) expect(await taken({ ...PUNCH, secondsAgo, timeSure: false })).toMatchObject({ secondsAgo });
      for (const secondsAgo of [0, 1e12]) expect(await taken({ ...PUNCH, secondsAgo })).toMatchObject({ secondsAgo });
      expect((await call('post', 'hr/me/punches', { ...PUNCH, secondsAgo: -0.001 }).expect(400)).body.error).toMatchObject({ code: 'BAD_CHECK_IN', details: { field: 'secondsAgo' } });
    });

    const badLocations: Record<string, unknown>[] = [
      { latitude: 90.1 }, { latitude: '13.08' }, { longitude: -180.1 }, { longitude: null }, { accuracy: -1 }, { accuracy: undefined }, { ageSeconds: 'old' }, { ageSeconds: undefined }, { mock: 0 }, { mock: undefined },
    ];
    const bad: [string, unknown, string | undefined][] = [
      ...Object.keys(PUNCH).map((field): [string, unknown, string] => [`without ${field}`, without(PUNCH, field), field]),
      ...Object.keys(without(without(PUNCH, 'location'), 'noLocation')).map((field): [string, unknown, string] => [`${field} is null`, { ...PUNCH, [field]: null }, field]),
      ...badLocations.map((more): [string, unknown, string] => [`location with ${JSON.stringify(more)}`, { ...PUNCH, location: { ...LOCATION, ...more } }, 'location']),
      ['an empty object', {}, 'key'],
      ['a key that is no UUID', { ...PUNCH, key: '12' }, 'key'],
      ['another kind', { ...PUNCH, kind: 'BREAK' }, 'kind'],
      ['seconds as text', { ...PUNCH, secondsAgo: '5' }, 'secondsAgo'],
      ['seconds as text while the time is not sure', { ...PUNCH, secondsAgo: '5', timeSure: false }, 'secondsAgo'],
      ['timeSure as text', { ...PUNCH, timeSure: 'true' }, 'timeSure'],
      ['photo as a number', { ...PUNCH, photo: 1 }, 'photo'],
      ['a phone time without offset', { ...PUNCH, phoneTime: '2026-12-24T08:58:03.120' }, 'phoneTime'],
      ['a phone time without milliseconds', { ...PUNCH, phoneTime: '2026-12-24T08:58:03+05:30' }, 'phoneTime'],
      ['a day that does not exist', { ...PUNCH, phoneTime: '2026-02-30T08:58:03.120Z' }, 'phoneTime'],
      ['a phone time as a number', { ...PUNCH, phoneTime: 1_766_000_000 }, 'phoneTime'],
      ['location and a reason for none', { ...PUNCH, noLocation: 'OFF' }, 'noLocation'],
      ['neither location nor a reason', { ...PUNCH, location: null }, 'noLocation'],
      ['another reason', { ...PUNCH, location: null, noLocation: 'TIRED' }, 'noLocation'],
      ['location as a list', { ...PUNCH, location: [] }, 'location'],
      ['location as text', { ...PUNCH, location: 'here' }, 'location'],
      ['an empty list', [], undefined],
      ['a list', [PUNCH], undefined],
    ];
    it.each(bad)('BAD_CHECK_IN: %s', async (_, body, field) => {
      const { error } = (await call('post', 'hr/me/punches', body).expect(400)).body;
      expect(error).toMatchObject({ code: 'BAD_CHECK_IN', message: 'This check-in cannot be read.' });
      expect(error.details?.field).toBe(field);
      expect(punches.receive).not.toHaveBeenCalled();
    });

    it.each(['null', '"IN"', '5', '{"key":', '{key: 1}', 'IN'])('BAD_CHECK_IN: %s, which no address gets to see', async (text) => {
      const sent = (path: string) => request(app.getHttpServer()).post(`/api/v1/${path}`).set('Content-Type', 'application/json').send(text).expect(400);
      expect((await sent('hr/me/punches')).body.error.code).toBe('BAD_CHECK_IN');
      expect((await sent('HR/me/punches/?x=1')).body.error.code).toBe('BAD_CHECK_IN');
      // Only there.
      for (const path of [`check-in-rules/${ID}`, `hr/me/punches/${ID}/photo`]) expect((await sent(path)).body.error.code).not.toBe('BAD_CHECK_IN');
    });

    it('BAD_CHECK_IN: a body of another type, or none', async () => {
      const sent = () => request(app.getHttpServer()).post('/api/v1/hr/me/punches');
      expect((await sent().expect(400)).body.error.code).toBe('BAD_CHECK_IN');
      expect((await sent().type('text/plain').send('hello').expect(400)).body.error.code).toBe('BAD_CHECK_IN');
      expect((await sent().type('form').send({ kind: 'IN' }).expect(400)).body.error.code).toBe('BAD_CHECK_IN');
    });
  });

  describe('the photo of a check-in', () => {
    const path = `/api/v1/hr/me/punches/${ID}/photo`;
    const send = () => request(app.getHttpServer()).post(path);
    const file = { filename: 'photo.jpg', contentType: 'image/jpeg' };
    const code = async (sent: request.Test) => {
      const { status, body } = await sent;
      expect(photos.receive).not.toHaveBeenCalled();
      return `${status} ${body.error?.code}`;
    };

    it('goes on as it was sent, up to 8 MB, whatever type the upload names, and also while the switch is off', async () => {
      isEnabled.mockResolvedValue(false);
      for (const size of [1, 1_048_576]) {
        const photo = Buffer.alloc(size, 7);
        const res = await send().attach('photo', photo, file).expect(200);
        expect(res.headers['cache-control']).toBe('no-store');
        const [user, , id, received] = photos.receive.mock.lastCall!;
        expect([user.id, id, photo.equals(received)]).toEqual(['u1', ID, true]);
      }
      await send().attach('photo', Buffer.from('x'), { filename: 'photo', contentType: 'application/octet-stream' }).expect(200);
    });

    it('goes on without the text fields that came with it', async () => {
      await send().field('takenWith', 'front').attach('photo', Buffer.from('x'), file).expect(200);
      expect(photos.receive.mock.lastCall![3]).toEqual(Buffer.from('x'));
    });

    it('takes the full picture of a phone', async () => {
      await send().attach('photo', Buffer.alloc(3_667_139), file).expect(200);
      expect(photos.receive.mock.lastCall![3]).toHaveLength(3_667_139);
    });

    it('BAD_PHOTO: every upload that arrived and is not one file named photo of at most 8 MB', async () => {
      const photo = Buffer.from('photo');
      expect(await code(send().attach('photo', Buffer.alloc(8 * 1_048_576 + 1), file))).toBe('400 BAD_PHOTO');
      expect(await code(send().attach('photo', photo, file).attach('photo', photo, file))).toBe('400 BAD_PHOTO');
      expect(await code(send().attach('image', photo, file))).toBe('400 BAD_PHOTO');
      expect(await code(send().field('note', 'x'.repeat(1001)).attach('photo', photo, file))).toBe('400 BAD_PHOTO');
      expect(await code(send().set('Content-Type', 'multipart/form-data').send('x'))).toBe('400 BAD_PHOTO');
      expect(await code(send().set('Content-Type', 'multipart/form-data; boundary=b').send('no part'))).toBe('400 BAD_PHOTO');
      expect(await code(send().set('Content-Type', 'multipart/form-data; boundary=b').send('--b\r\nContent-Disposition: form-data; name="photo"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\nhalf a pho'))).toBe('400 BAD_PHOTO');
    });

    it('without a file the service decides, after it knows who asks', async () => {
      await send().expect(200);
      await send().set('Content-Type', 'image/jpeg').send('photo').expect(200);
      await send().field('photo', 'text').expect(200);
      for (const call of photos.receive.mock.calls) expect(call[3]).toBeUndefined();
    });

    it('a fault after the upload is no BAD_PHOTO', async () => {
      photos.receive.mockRejectedValue(new Error('no database'));
      const { status, body } = await send().attach('photo', Buffer.from('x'), file);
      expect([status, body.error.code]).toEqual([500, expect.not.stringContaining('PHOTO')]);
    });

    it('an upload that is cut off on the way never reaches the service, and the server goes on', async () => {
      await app.listen(0, '127.0.0.1');
      const { port } = app.getHttpServer().address() as AddressInfo;
      await new Promise<void>((done) => {
        const cut = http.request({ port, path, method: 'POST', headers: { 'Content-Type': 'multipart/form-data; boundary=b', 'Content-Length': 5000 } });
        cut.on('error', () => done());
        cut.write('--b\r\nContent-Disposition: form-data; name="photo"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\nhalf');
        setTimeout(() => cut.destroy(new Error('cut')), 100);
      });
      await send().attach('photo', Buffer.from('x'), file).expect(200);
      expect(photos.receive).toHaveBeenCalledTimes(1);
    });
  });

  describe('the own days', () => {
    it('are asked for by two days, and no cache keeps them', async () => {
      attendance.days.mockResolvedValue([]);
      for (const path of ['hr/me/attendance', 'hr/me/days?from=2026-12-01&to=2026-12-31']) expect((await call('get', path).expect(200)).headers['cache-control']).toBe('no-store');
      expect(attendance.days).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }), expect.anything(), { from: '2026-12-01', to: '2026-12-31' });
      expect((await call('post', 'hr/me/punches', PUNCH).expect(201)).headers['cache-control']).toBe('no-store');
    });

    it('name the field that is wrong', async () => {
      const bad = [['from=2026-12-01', 'to'], ['to=2026-12-01', 'from'], ['from=2026-02-30&to=2026-12-01', 'from'], ['from=0000-01-01&to=2026-12-01', 'from'], ['from=2026-12-01&to=1', 'to'], [`from=2026-12-01&to=2026-12-02&employeeId=${ID}`, 'employeeId']];
      for (const [query, field] of bad) expect((await call('get', `hr/me/days?${query}`).expect(400)).body.error).toMatchObject({ details: { field } });
      expect(attendance.days).not.toHaveBeenCalled();
    });
  });

  describe('asking for a correction', () => {
    it('goes on as it was sent, the reason tidied, and no cache keeps an answer', async () => {
      const caller = expect.objectContaining({ id: 'u1' });
      // The service itself asks for the switch, after it knows who asks.
      isEnabled.mockResolvedValue(false);
      for (const body of [ASKED, without(ASKED, 'checkIn'), without(ASKED, 'checkOut')]) {
        expect((await call('post', 'hr/me/corrections', { ...body, reason: '  The phone \n was empty ' }).expect(201)).headers['cache-control']).toBe('no-store');
        expect(corrections.ask).toHaveBeenLastCalledWith(caller, expect.anything(), body);
      }
      expect((await call('post', `hr/me/corrections/${ID}/cancel`).expect(200)).headers['cache-control']).toBe('no-store');
      expect(corrections.cancel).toHaveBeenLastCalledWith(caller, expect.anything(), ID);
      corrections.list.mockResolvedValue({ data: [], meta: { firstDay: '2026-12-17' } });
      const { body, headers } = await call('get', 'hr/me/corrections').expect(200);
      expect([body.data, body.meta.firstDay, headers['cache-control']]).toEqual([[], '2026-12-17', 'no-store']);
    });

    it('names the field that is wrong, in a sentence', async () => {
      const bad: [string, unknown][] = [
        ['key', undefined], ['key', '12'], ['date', undefined], ['date', '24.12.2026'], ['date', '2026-02-30'], ['checkIn', null], ['checkIn', '9:02'], ['checkIn', '24:00'], ['checkOut', null], ['checkOut', ''], ['checkOut', 1905],
        ['reason', undefined], ['reason', '   '], ['reason', 'x'.repeat(501)], ['reason', 5], ['employeeId', ID],
      ];
      for (const [field, value] of bad) {
        const { error } = (await call('post', 'hr/me/corrections', { ...ASKED, [field]: value }).expect(400)).body;
        expect([field, value, error.details?.field]).toEqual([field, value, field]);
        expect(error.message).toMatch(/^[A-Z][^.]*\.$/);
      }
      await call('post', 'hr/me/corrections/12/cancel').expect(400);
      expect([...corrections.ask.mock.calls, ...corrections.cancel.mock.calls]).toEqual([]);
    });
  });

  describe('the rules of a person', () => {
    it('go on as they were sent, the reason tidied', async () => {
      await call('get', `check-in-rules/${ID}`).expect(200);
      expect(rules.of).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }), ID);
      await call('post', `check-in-rules/${ID}`, { ...RULE, reason: '  Field \n staff ' }).expect(201);
      expect(rules.set).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }), ID, RULE);
      await call('delete', `check-in-rules/${ID}/${ID}`).expect(200);
      expect(rules.takeBack).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }), ID, ID);
    });

    it('name the field that is wrong, in a sentence', async () => {
      const bad: [string, unknown][] = [
        ...Object.keys(RULE).map((field): [string, unknown] => [field, undefined]),
        ['way', 'SMS'], ['shopIds', ID], ['shopIds', ['x']], ['shopIds', [ID, ID]], ['shopIds', Array.from({ length: 201 }, (_, n) => `7c0e6d2a-1111-4222-8333-${String(n).padStart(12, '0')}`)], ['outside', 'yes'], ['outside', null],
        ['from', '04/01/2027'], ['from', '2027-02-30'], ['reason', '   '], ['reason', 'x'.repeat(501)], ['reason', 5], ['employeeId', ID],
      ];
      for (const [field, value] of bad) {
        const { error } = (await call('post', `check-in-rules/${ID}`, { ...RULE, [field]: value }).expect(400)).body;
        expect(error).toMatchObject({ code: 'BAD_REQUEST', message: expect.stringMatching(/^[A-Z][^.]*\.$/), details: { field } });
      }
      await call('get', 'check-in-rules/12').expect(400);
      expect(rules.set).not.toHaveBeenCalled();
    });

    it('are closed while attendance is off, and not changed with an API key or through support access', async () => {
      for (const kind of ['apiKeyId', 'supportSessionId']) {
        signedIn[kind] = 'x';
        await call('get', `check-in-rules/${ID}`).expect(200);
        await call('post', `check-in-rules/${ID}`, RULE).expect(403);
        await call('delete', `check-in-rules/${ID}/${ID}`).expect(403);
        delete signedIn[kind];
      }
      isEnabled.mockResolvedValue(false);
      await call('get', `check-in-rules/${ID}`).expect(403);
      await call('post', `check-in-rules/${ID}`, RULE).expect(403);
      await call('delete', `check-in-rules/${ID}/${ID}`).expect(403);
    });
  });

  it('every body and answer is described field by field', () => {
    type Schema = { $ref?: string; type?: string; items?: Schema; allOf?: Schema[]; properties?: Record<string, Schema>; description?: string };
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const schemas = document.components!.schemas as Record<string, Schema>;
    const open = (schema: Schema): Schema => {
      const ref = schema.$ref ?? schema.allOf?.[0].$ref;
      return ref ? schemas[ref.split('/').at(-1)!] : schema;
    };
    /** Every field below a schema, such as data.day.punches.id. */
    const fields = (schema: Schema, path = ''): string[] => {
      const { type, items, properties } = open(schema);
      if (items) return fields(items, path);
      if (!properties) {
        expect([path, type]).toEqual([path, expect.stringMatching(/^(string|number|integer|boolean)$/)]);
        return [path];
      }
      return Object.entries(properties).flatMap(([name, field]) => fields(field, path ? `${path}.${name}` : name));
    };
    const answers = Object.values(document.paths).flatMap((path) => Object.values(path as Record<string, { responses: Record<string, { content?: Record<string, { schema: Schema }> }>; requestBody?: { content: Record<string, { schema: Schema }> } }>))
      .flatMap(({ responses, requestBody }) => [responses[200] ?? responses[201], requestBody].flatMap((one) => (one ? [fields(Object.values(one.content!)[0].schema)] : [])));
    expect(answers).toHaveLength(31);
    expect(answers).toEqual(expect.arrayContaining([['photo'], ['success', 'data.photo']]));
    expect(answers.find((one) => one.includes('data.canCheckInOutside'))).toEqual(expect.arrayContaining(['data.serverTime', 'data.way', 'data.shops.radius', 'data.days.punches.marks']));
    const punch = answers.find((one) => one.includes('data.punch.id'))!;
    expect(punch).toEqual(expect.arrayContaining(['data.punch.marks', 'data.punch.shop.name', 'data.day.shift.restFrom', 'data.day.closedAt', 'data.day.punches.distance']));
    expect(answers.find((one) => one.includes('location.mock'))).toHaveLength(12);
    expect(answers.find((one) => one.includes('data.mayOpenPhotos'))).toEqual(expect.arrayContaining(['data.shop.name', 'data.day.punches.decision.by', 'data.day.corrected.times.checkIn', 'data.day.endOpen', 'data.day.kept.reason', 'data.waiting', 'data.canChange', 'data.seen', 'data.request.asked.checkIn']));
    expect(answers.find((one) => one.includes('meta.firstDay'))).toEqual(expect.arrayContaining(['data.date', 'data.asked.checkOut', 'data.recorded.closedAt', 'data.waitingFor.as', 'data.steps.comment']));
    // Who decided, whether the end is settled, and that HR kept the day is only for HR.
    expect(punch.some((field) => /decision|endOpen|^data\.day\.kept/.test(field))).toBe(false);
    expect(answers.find((one) => one.includes('data.results.problem'))).toEqual(expect.arrayContaining(['data.done', 'data.results.before.closedAt', 'data.results.after.waiting', 'data.results.seen']));
    expect(answers.find((one) => one.includes('data.absent'))).toEqual(expect.arrayContaining(['data.days.corrected', 'meta.nextCursor']));
    expect(answers).toEqual(expect.arrayContaining([['seen'], ['days.employeeId', 'days.date', 'days.seen', 'change.kind', 'change.checkIn', 'change.checkOut', 'change.first', 'change.second', 'reason', 'preview']]));
  });
});
