import { randomUUID } from 'crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HttpException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { BillingCycle, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import type { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import type { DecidedDto, ListApprovalsDto } from '../src/modules/attendance/approvals.dto';
import { ApprovalsService, type Approval, type ApprovalsPage } from '../src/modules/attendance/approvals.service';
import { AttendanceChangesService } from '../src/modules/attendance/attendance-changes.service';
import type { ChangeDto } from '../src/modules/attendance/attendance.dto';
import { AttendanceService } from '../src/modules/attendance/attendance.service';
import { MeService } from '../src/modules/attendance/me.service';
import type { AskCorrectionDto } from '../src/modules/attendance/my-corrections.dto';
import { MyAttendanceService } from '../src/modules/attendance/my-attendance.service';
import { MyCorrectionsService } from '../src/modules/attendance/my-corrections.service';
import type { PunchAnswerDto, PunchBodyDto, PunchLocationDto } from '../src/modules/attendance/punches.dto';
import { PunchesService } from '../src/modules/attendance/punches.service';
import { AuditService } from '../src/modules/audit/audit.service';
import type { CreateEmployeeDto } from '../src/modules/employees/dto/create-employee.dto';
import { NoticePeopleService } from '../src/modules/hr-notice/notice-people.service';
import { EmployeesService } from '../src/modules/employees/employees.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import type { SaveHrShopDto } from '../src/modules/hr-setup/hr-shops.dto';
import { HrShopsService } from '../src/modules/hr-setup/hr-shops.service';
import { RosterService } from '../src/modules/hr-setup/roster.service';
import { ShiftsService } from '../src/modules/hr-setup/shifts.service';
import { StaffPhonesService } from '../src/modules/staff-logins/staff-phones.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const MAIN = { latitude: 13.0827, longitude: 80.2707 };
const PLACE = { ...MAIN, radius: 100, outside: 'FLAG', noLocation: 'FLAG', attendanceFrom: '2026-11-01' } as const satisfies SaveHrShopDto;
const AT_MAIN: PunchLocationDto = { ...MAIN, accuracy: 12.5, ageSeconds: 3, mock: false };
/** 300 m from the shop. */
const AWAY: PunchLocationDto = { ...AT_MAIN, latitude: 13.0854 };
/** An instant of December 2026 by the clocks in India: "24 08:58". */
const india = (text: string) => new Date(`2026-12-${text.replace(' ', 'T')}:00+05:30`).toISOString();
const PRESENT = { kind: 'RESULT', first: 'PRESENT', second: 'PRESENT' } as const;
const ABSENT = { kind: 'RESULT', first: 'ABSENT', second: 'ABSENT' } as const;
const MIGRATION = join(__dirname, '../prisma/migrations/20270721050000_hr_correction_requests/migration.sql');

/** What staff ask for, and what waits for HR, on a real database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('Approvals (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let punches: PunchesService;
  let mine: MyCorrectionsService;
  let approvals: ApprovalsService;
  let flags: FeatureFlagsService;
  let me: MeService;
  let attendance: AttendanceService;
  let changes: AttendanceChangesService;
  let history: HrHistoryService;
  let phones: StaffPhonesService;
  let shops: HrShopsService;
  let shifts: ShiftsService;
  let roster: RosterService;
  let employees: EmployeesService;
  let roles: Record<string, string>;
  /** Companies with the switch hr-office. */
  const withHrRole = new Set<string>();
  /** Companies without the switch hr-attendance. */
  const switchedOff = new Set<string>();
  const companies: string[] = [];
  const users: string[] = [];
  let seq = 0;
  /** How many reads went to the database, counted below Prisma. */
  let queries = 0;
  jest.setTimeout(180_000);

  type Company = { hr: RequestUser; companyId: string; main: string; second: string; day: string; night: string };
  type Worker = { of: Company; id: string; userId: string; device: string; more: Partial<RequestUser> };
  const RIGHTS = ['employee:read', 'employee:write'];

  async function account(name: string, role: RoleName, companyId: string, more: Partial<Prisma.CompanyMembershipUncheckedCreateInput> = {}): Promise<string> {
    const { id } = await prisma.user.create({ data: { name, email: `hq-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId: roles[role] } });
    users.push(id);
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId: roles[role], ...more } });
    return id;
  }

  /** Two shops, attendance from 1 November, a day shift with a rest and a night shift. */
  async function company(place: Partial<SaveHrShopDto> = {}): Promise<Company> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `HQ${tag}${n}`, companyName: `Approvals ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY } });
    companies.push(companyId);
    const shop = async (shopName: string) => {
      const s = ++seq;
      return (await prisma.shop.create({ data: { companyId, shopNumber: `HQ-${tag}-${s}`, shopName, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `hq-${tag.toLowerCase()}-${s}@e2e.local` } })).id;
    };
    const [main, second] = [await shop('Main'), await shop('Second')];
    const id = await account('The Owner', RoleName.OWNER, companyId);
    const own: Company = { companyId, main, second, day: '', night: '', hr: { id, email: 'owner@e2e.local', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: [main, second], permissions: RIGHTS } };
    for (const one of [main, second]) await as(own, (hr) => shops.save(hr, one, { ...PLACE, ...place }));
    own.day = (await as(own, (hr) => shifts.add(hr, { name: 'Day', starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00', graceMinutes: 0 }))).id;
    own.night = (await as(own, (hr) => shifts.add(hr, { name: 'Night', starts: '22:00', ends: '06:00', restFrom: null, restTo: null, graceMinutes: 0 }))).id;
    return own;
  }

  /** Runs a call as over HTTP: inside the company, never above it. */
  const as = <T>(of: Company, fn: (hr: RequestUser) => Promise<T>, more: Partial<RequestUser> = {}) =>
    TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () => await fn({ ...of.hr, ...more }));

  /** Somebody of the main shop with the day shift every day from 1 November, signed in on their phone. */
  async function worker(of: Company, { shiftId = of.day, membership, role = RoleName.STAFF, ...more }: Partial<CreateEmployeeDto> & { shiftId?: string; role?: RoleName; membership?: Partial<Prisma.CompanyMembershipUncheckedCreateInput> } = {}): Promise<Worker> {
    const userId = await account(more.name ?? 'Asha', role, of.companyId, membership);
    const { id } = await as(of, (hr) => employees.create(hr, { name: 'Asha', employeeCode: `E${++seq}`, shopId: of.main, userId, ...more }));
    await as(of, (hr) => roster.giveUsual(hr, { employeeIds: [id], shiftId, weeklyOffs: [], from: '2026-11-01', reason: 'Entered late' }));
    const device = `phone-${tag}-${++seq}`;
    await prisma.session.create({ data: { userId, refreshHash: 'x', client: 'hr-app', deviceId: device, activeCompanyId: of.companyId, createdAt: new Date('2020-01-01'), expiresAt: new Date('2030-01-01') } });
    return { of, id, userId, device, more: { id: userId, role, permissions: [], ...(membership?.isHr ? { isHr: true } : {}) } };
  }
  /** A company with the HR role on, and Meena who works for HR and in the shop. */
  async function office(place: Partial<SaveHrShopDto> = {}): Promise<{ of: Company; meena: Worker; asMeena: Partial<RequestUser> }> {
    const of = await company(place);
    withHrRole.add(of.companyId);
    const meena = await worker(of, { name: 'Meena', membership: { isHr: true } });
    return { of, meena, asMeena: { id: meena.userId, role: RoleName.STAFF, isHr: true, permissions: RIGHTS } };
  }

  const appOf = ({ of, device, more }: Worker) => [{ ...of.hr, ...more, appDeviceId: device }, { 'x-client': 'hr-app', 'x-device-id': device, 'x-device-name': 'Vivo Y18' }] as const;
  /** A tap at a time, "24 08:58", that arrives at once, or when `arrives` says. The clock stays there. */
  async function tap(who: Worker, time: string, { arrives = time, ...more }: Partial<PunchBodyDto> & { arrives?: string } = {}): Promise<PunchAnswerDto> {
    clock(arrives);
    const secondsAgo = (Date.parse(india(arrives)) - Date.parse(india(time))) / 1000;
    const body: PunchBodyDto = { key: randomUUID(), kind: 'IN', secondsAgo, timeSure: true, phoneTime: '2026-12-24T08:58:03.120+05:30', location: AT_MAIN, noLocation: null, photo: true, ...more };
    const answer = await as(who.of, () => punches.receive(...appOf(who), body));
    await prisma.hrPunch.update({ where: { id: answer.punch.id }, data: { photo: 'HERE' } });
    return answer;
  }
  /** Came and went. */
  const worked = async (who: Worker, day: string, [from, to] = ['08:55', '18:05']) => { await tap(who, `${day} ${from}`); await tap(who, `${day} ${to}`, { kind: 'OUT' }); };
  /** Only the clock: the database driver needs its timers. */
  const at = (instant: string | number) => jest.useFakeTimers({ now: new Date(instant), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  const clock = (text: string) => at(india(text));

  const ask = (who: Worker, day: string, more: Partial<AskCorrectionDto> = {}) =>
    as(who.of, () => mine.ask(...appOf(who), { key: randomUUID(), date: `2026-12-${day}`, reason: 'The phone was empty', ...('checkIn' in more || 'checkOut' in more ? {} : { checkIn: '09:02', checkOut: '19:05' }), ...more }));
  /** On a day with a check-in from the phone. */
  const askEnd = (who: Worker, day: string) => ask(who, day, { checkOut: '19:05' });
  const own = (who: Worker) => as(who.of, () => mine.list(...appOf(who)));
  const cancel = (who: Worker, id: string) => as(who.of, () => mine.cancel(...appOf(who), id));
  const say = (of: Company, ids: string[], decision: 'APPROVED' | 'REJECTED', comment?: string, more?: Partial<RequestUser>) => as(of, (hr) => changes.decideRequests(hr, { ids, decision, comment }), more);
  const waiting = (of: Company, query: ListApprovalsDto = {}, more?: Partial<RequestUser>) => as(of, (hr) => approvals.list(hr, { take: 100, ...query }), more) as Promise<ApprovalsPage<Approval>>;
  const decided = async (of: Company, query: ListApprovalsDto = {}) => (await as(of, (hr) => approvals.list(hr, { tab: 'DECIDED', take: 100, ...query }))) as ApprovalsPage<DecidedDto>;
  const counts = (of: Company, shopId?: string, more?: Partial<RequestUser>) => as(of, (hr) => approvals.counts(hr, { shopId }), more);
  /** A setting of HR from a day of December on. */
  const setting = (of: Company, key: string, value: string | number, from: string) =>
    prisma.hrCompanyRule.create({ data: { companyId: of.companyId, key, value, validFrom: new Date(`2026-12-${from}`), reason: 'x', setById: of.hr.id } });
  /** The privacy notice of a company, and who does not agree to it. */
  const notice = (of: Company, version = 1) => prisma.hrNotice.create({ data: { companyId: of.companyId, version, bankVersion: 1, text: 'x', bankText: 'x', contactName: 'x', contactReach: 'x', validFrom: new Date(`2026-12-${version}`), publishedAt: new Date('2026-12-01'), edit: version, editedAt: new Date() } });
  const notAgreed = (who: Worker, noticeId: string, time: string, reply: 'NOT_AGREED' | 'READ' = 'NOT_AGREED') =>
    prisma.hrNoticeAnswer.create({ data: { companyId: who.of.companyId, employeeId: who.id, noticeId, reply, way: 'APP', language: 'EN', key: randomUUID(), day: new Date(`2026-12-${time.slice(0, 2)}`), answeredAt: new Date(india(time)) } });
  const way = (who: Worker, how: 'PHONE' | 'HR_MARKS', from: string) => prisma.hrPersonCheckInRule.create({ data: { companyId: who.of.companyId, employeeId: who.id, validFrom: new Date(`2026-12-${from}`), way: how, outside: false, reason: 'x' } });
  /** Kind and day, as "CHECK_OUT 24". */
  const short = ({ data }: { data: Pick<Approval, 'kind' | 'date'>[] }) => data.map(({ kind, date }) => [kind, date?.slice(8)].filter(Boolean).join(' '));

  const dayOf = (who: Pick<Worker, 'of' | 'id'>, day: string) => as(who.of, (hr) => attendance.ofPerson(hr, who.id, `2026-12-${day}`));
  const decide = (of: Company, ids: string[], verdict: 'ACCEPTED' | 'REJECTED', reason?: string, undecided?: boolean) => as(of, (hr) => changes.decide(hr, { ids, verdict, reason, undecided }));
  const correct = (who: Pick<Worker, 'of' | 'id'>, day: string, change: ChangeDto, reason = 'Seen at work') =>
    as(who.of, (hr) => changes.correct(hr, { days: [{ employeeId: who.id, date: `2026-12-${day}` }], change, reason, preview: false }));
  const confirm = (who: Pick<Worker, 'of' | 'id'>, day: string, time = '18:00') =>
    as(who.of, (hr) => changes.confirm(hr, { days: [{ employeeId: who.id, date: `2026-12-${day}`, time: india(`${day} ${time}`) }] }));
  /** Another phone than the one before, on which the person signs in and opens the app. */
  async function newPhone(who: Worker, name: string): Promise<string> {
    const device = `phone-${tag}-${++seq}`;
    await prisma.session.create({ data: { userId: who.userId, refreshHash: 'x', client: 'hr-app', deviceId: device, activeCompanyId: who.of.companyId, createdAt: new Date('2020-01-01'), expiresAt: new Date('2030-01-01') } });
    const [user, headers] = appOf({ ...who, device });
    await as(who.of, () => mine.list(user, { ...headers, 'x-device-name': name }));
    return (await prisma.staffPhone.findFirstOrThrow({ where: { employeeId: who.id, deviceId: device } })).id;
  }
  const problems = ({ results }: { results: { problem: string | null }[] }) => results.map(({ problem }) => problem);
  const request = (id: string) => prisma.hrCorrectionRequest.findUniqueOrThrow({ where: { id } });
  const linesOf = async (who: Worker) =>
    (await as(who.of, (hr) => history.list(hr, { employeeId: who.id, take: 100 }))).data.filter(({ action }) => /^REQUEST/.test(action)).reverse().map(({ action, reason, changes: all }) => ({ action, reason, changes: all }));

  /** Status with the code or the named field of a refusal, or 'done'. */
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
    return [error.getStatus(), code ?? details?.field].filter(Boolean).join(' ');
  });
  const detailsOf = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => (error.getResponse() as { details?: unknown }).details);

  /** Every read runs in a transaction, which first says whose rows it may see. */
  function countQueries() {
    const { connect } = PrismaPg.prototype;
    jest.spyOn(PrismaPg.prototype, 'connect').mockImplementation(async function connectCounted(this: PrismaPg) {
      const database = await connect.call(this);
      const start = database.startTransaction.bind(database);
      database.startTransaction = async (level) => {
        const tx = await start(level);
        const read = tx.queryRaw.bind(tx);
        tx.queryRaw = (sql) => { queries += 1; return read(sql); };
        return tx;
      };
      return database;
    });
  }

  beforeAll(async () => {
    countQueries();
    prisma = new PrismaService();
    await prisma.$connect();
    await prisma.role.createMany({ data: [{ name: RoleName.STAFF, permissions: [] }], skipDuplicates: true });
    roles = Object.fromEntries((await prisma.role.findMany()).map((role) => [role.name, role.id]));
    const audit = new AuditService(prisma);
    const hrOffice = new HrOffice({ isEnabled: async (companyId: string) => withHrRole.has(companyId) } as unknown as FeatureFlagsService);
    flags = { isEnabled: async (companyId: string) => !switchedOff.has(companyId) } as unknown as FeatureFlagsService;
    phones = new StaffPhonesService(prisma, audit);
    me = new MeService(prisma, phones);
    punches = new PunchesService(prisma, flags, me, { isOn: async () => false } as never);
    mine = new MyCorrectionsService(prisma, flags, me);
    approvals = new ApprovalsService(prisma, hrOffice, flags, new NoticePeopleService(prisma, audit, hrOffice));
    attendance = new AttendanceService(prisma, audit, hrOffice);
    changes = new AttendanceChangesService(prisma, audit, hrOffice);
    history = new HrHistoryService(prisma, hrOffice);
    shops = new HrShopsService(prisma, audit);
    shifts = new ShiftsService(prisma, audit);
    roster = new RosterService(prisma, audit, hrOffice);
    employees = new EmployeesService(prisma, {} as never, audit, hrOffice, { isNeeded: async () => false } as never);
  });
  beforeEach(() => { clock('24 20:00'); });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.session.deleteMany({ where: { userId: { in: users } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  describe('asking in the app', () => {
    it('keeps what counted when it was sent beside what is asked, and changes nothing on the day', async () => {
      const who = await worker(await company());
      await tap(who, '24 09:12');
      clock('24 20:00');
      const before = await dayOf(who, '24');
      const sent = await askEnd(who, '24');
      expect(sent).toEqual({
        id: expect.any(String), date: '2026-12-24', status: 'WAITING', reason: 'The phone was empty', askedAt: india('24 20:00'),
        asked: { checkIn: null, checkOut: india('24 19:05') }, recorded: { checkIn: india('24 09:12'), checkOut: null, closedAt: null },
        waitingFor: { as: 'OWNER', name: 'The Owner' }, steps: [{ kind: 'SENT', at: india('24 20:00'), by: null, as: null, comment: null }],
      });
      expect(before.request).toBeNull();
      expect(await dayOf(who, '24')).toEqual({ ...before, request: { id: sent.id, asked: sent.asked, recorded: sent.recorded, reason: sent.reason, askedAt: sent.askedAt } });

      // The day goes on; the request keeps what it said.
      await tap(who, '24 20:30', { kind: 'OUT' });
      expect(await own(who)).toEqual({ data: [sent], meta: { firstDay: '2026-12-17' } });
    });

    it('the same key again is the same request, also after it was decided; with other content it is refused', async () => {
      const who = await worker(await company());
      const [key, times] = [randomUUID(), { checkIn: '09:02', checkOut: '19:05' }];
      const sent = await ask(who, '23', { key, ...times });
      expect(await ask(who, '23', { key, ...times })).toEqual(sent);
      expect(await refusal(ask(who, '23', { key, ...times, reason: 'Another' }))).toBe('409 KEY_USED');
      expect(await refusal(ask(who, '23', { key, checkIn: '09:02' }))).toBe('409 KEY_USED');
      expect(await refusal(ask(who, '23', { key, checkIn: '09:03', checkOut: '19:05' }))).toBe('409 KEY_USED');
      expect(await refusal(ask(who, '22', { key, ...times }))).toBe('409 KEY_USED');
      await say(who.of, [sent.id], 'REJECTED', 'You were not here');
      expect(await ask(who, '23', { key, ...times })).toMatchObject({ id: sent.id, status: 'REJECTED' });
      expect(await prisma.hrCorrectionRequest.count({ where: { employeeId: who.id } })).toBe(1);
    });

    it('one request for a day waits at a time, also when many are sent at once', async () => {
      const who = await worker(await company());
      const all = await Promise.all(Array.from({ length: 5 }, (_, n) => refusal(ask(who, '23', { checkIn: '09:02', checkOut: `19:0${n}` }))));
      expect(all.sort()).toEqual([...Array(4).fill('409 ALREADY_ASKED'), 'done']);
      const [{ id }] = (await own(who)).data;
      expect(await detailsOf(ask(who, '23'))).toEqual({ id });
      expect(await refusal(ask(who, '22'))).toBe('done');
      await cancel(who, id);
      expect(await refusal(ask(who, '23'))).toBe('done');

      const key = randomUUID();
      expect(new Set((await Promise.all(Array.from({ length: 5 }, () => ask(who, '21', { key })))).map((one) => one.id)).size).toBe(1);
    });

    it('refuses a day to come, one more than 7 days ago, and one without employment or attendance', async () => {
      const of = await company({ attendanceFrom: '2026-12-19' });
      const who = await worker(of, { joiningDate: '2026-12-21' });
      clock('24 20:00');
      expect(await refusal(ask(who, '24'))).toBe('done');
      expect(await refusal(ask(who, '25'))).toBe('400 date');
      expect(await refusal(ask(who, '20'))).toBe('409 NOT_WORKING_THEN');
      const early = await worker(of, { name: 'Bala' });
      expect(await refusal(ask(early, '19'))).toBe('done');
      expect(await refusal(ask(early, '18'))).toBe('409 ATTENDANCE_NOT_STARTED');
      expect(await refusal(ask(early, '16'))).toBe('409 TOO_FAR_BACK');
      expect(await detailsOf(ask(early, '16'))).toEqual({ firstDay: '2026-12-17' });
      // It counts by the clocks of the company, half an hour after midnight there.
      clock('25 00:30');
      expect((await own(early)).meta).toEqual({ firstDay: '2026-12-18' });
      expect(await refusal(ask(early, '17'))).toBe('409 TOO_FAR_BACK');
    });

    it('goes as far back as the setting of the day it is sent on says, and never before last month', async () => {
      const of = await company();
      const who = await worker(of);
      await setting(of, 'CORRECTION_DAYS', 2, '24');
      await setting(of, 'CORRECTION_DAYS', 31, '26');
      const now = async () => (await as(of, () => new MyAttendanceService(prisma, flags, me).now(...appOf(who)))).correctionDays;
      clock('23 23:59');
      expect([(await own(who)).meta.firstDay, await now()]).toEqual(['2026-12-16', 7]);
      clock('24 00:01');
      expect([(await own(who)).meta.firstDay, await now()]).toEqual(['2026-12-22', 2]);
      expect([await refusal(ask(who, '21')), await refusal(ask(who, '22'))]).toEqual(['409 TOO_FAR_BACK', 'done']);
      await expect(ask(who, '21')).rejects.toMatchObject({ response: { message: 'You can ask for a correction of a day from 22 December 2026 on. Ask HR about an older day.' } });
      clock('26 09:00');
      expect([(await own(who)).meta.firstDay, await now()]).toEqual(['2026-11-25', 31]);
      // On 1 January the days of November are over for HR too.
      at('2026-12-31T19:00:00Z');
      expect([(await own(who)).meta.firstDay, await now()]).toEqual(['2026-12-01', 31]);
    });

    it('takes the times that HR could type, and names the wrong one', async () => {
      const who = await worker(await company());
      await tap(who, '24 09:12');
      clock('24 12:00');
      expect(await refusal(ask(who, '24', { checkIn: undefined, checkOut: undefined }))).toBe('400 checkIn');
      expect(await refusal(ask(who, '24', { checkOut: '19:05' }))).toBe('400 checkOut');
      expect(await refusal(ask(who, '24', { checkIn: '13:00' }))).toBe('400 checkIn');
      expect(await prisma.hrCorrectionRequest.count()).toBe(await prisma.hrCorrectionRequest.count({ where: { NOT: { employeeId: who.id } } }));

      const night = await worker(who.of, { name: 'Night', shiftId: who.of.night });
      clock('24 12:00');
      expect((await ask(night, '23', { checkIn: '22:02', checkOut: '06:10' })).asked).toEqual({ checkIn: india('23 22:02'), checkOut: india('24 06:10') });
    });

    it('can be taken back while it waits; a second time gives the same answer', async () => {
      const who = await worker(await company());
      const { id } = await ask(who, '23');
      clock('24 21:00');
      const back = await cancel(who, id);
      expect(back).toMatchObject({ status: 'CANCELLED', waitingFor: null, steps: [{ kind: 'SENT' }, { kind: 'CANCELLED', at: india('24 21:00'), by: null, as: null, comment: null }] });
      clock('24 21:05');
      expect(await cancel(who, id)).toEqual(back);
      expect(problems(await say(who.of, [id], 'APPROVED'))).toEqual(['The person has taken this request back.']);

      const other = await ask(who, '22');
      await say(who.of, [other.id], 'REJECTED', 'You were not here');
      expect(await refusal(cancel(who, other.id))).toBe('409 ALREADY_DECIDED');
      expect(await detailsOf(cancel(who, other.id))).toEqual({ status: 'REJECTED', by: 'The Owner', at: india('24 21:05') });
    });

    it('everybody sees and changes only their own', async () => {
      const [a, b] = [await company(), await company()];
      const [asha, bala, other] = [await worker(a), await worker(a, { name: 'Bala' }), await worker(b)];
      const { id } = await ask(asha, '23');
      for (const who of [bala, other]) {
        expect((await own(who)).data).toEqual([]);
        expect(await refusal(cancel(who, id))).toBe('404 REQUEST_NOT_FOUND');
      }
      expect(await refusal(cancel(asha, randomUUID()))).toBe('404 REQUEST_NOT_FOUND');
      expect((await request(id)).status).toBe('WAITING');
    });

    it('needs the switch, a linked login and the own phone', async () => {
      const who = await worker(await company());
      const { id } = await ask(who, '23');
      const all = async (by: Worker) => [...new Set([await refusal(own(by)), await refusal(ask(by, '22')), await refusal(cancel(by, id))])];
      expect(await all({ ...who, device: 'another-phone' })).toEqual(['401 PHONE_SIGNED_OUT']);
      switchedOff.add(who.of.companyId);
      expect(await all(who)).toEqual(['403 ATTENDANCE_OFF']);
      switchedOff.delete(who.of.companyId);
      await prisma.employee.update({ where: { id: who.id }, data: { userId: null } });
      expect(await all(who)).toEqual(['403 NOT_AN_EMPLOYEE']);
    });

    /** Who stands for HR from the beginning of the month on. */
    const nameContact = (of: Company, userId: string) =>
      prisma.hrCompanyRule.create({ data: { companyId: of.companyId, key: 'HR_CONTACT', value: userId, validFrom: new Date('2026-12-01'), reason: 'x', setById: of.hr.id } });

    it('says who decides: whoever stands for HR, and the Owner when that is the person themself', async () => {
      const { of, meena } = await office();
      await nameContact(of, meena.userId);
      const asha = await worker(of);
      expect((await ask(asha, '23')).waitingFor).toEqual({ as: 'HR', name: 'Meena' });
      expect((await ask(meena, '23')).waitingFor).toEqual({ as: 'OWNER', name: 'The Owner' });

      // Only the Owner decides about somebody who works for HR, also when there is a colleague in HR.
      const kavya = await worker(of, { name: 'Kavya', membership: { isHr: true } });
      const { id, waitingFor } = await ask(kavya, '23');
      expect(waitingFor).toEqual({ as: 'OWNER', name: 'The Owner' });
      const asMeena = { id: meena.userId, role: RoleName.STAFF, isHr: true, permissions: RIGHTS };
      expect((await waiting(of, { kind: 'CORRECTION' }, asMeena)).data.map(({ name, onlyOwner }) => [name, onlyOwner]).sort()).toEqual([['Asha', false], ['Kavya', true], ['Meena', true]]);
      expect(problems(await say(of, [id], 'APPROVED', undefined, asMeena))).toEqual(['This person works for HR. Only the Owner can decide about it.']);
      expect((await say(of, [id], 'APPROVED')).done).toBe(1);
    });

    it('names the Owner also when the person has one login for the app and another one for HR', async () => {
      const { of } = await office();
      const divya = await worker(of, { name: 'Divya' });
      const forHr = await account('Divya', RoleName.STAFF, of.companyId, { isHr: true, ownEmployeeId: divya.id });
      await nameContact(of, forHr);
      const { id, waitingFor } = await ask(divya, '23');
      expect(waitingFor).toEqual({ as: 'OWNER', name: 'The Owner' });
      const asDivya = { id: forHr, role: RoleName.STAFF, isHr: true, permissions: RIGHTS, ownEmployeeId: divya.id };
      expect((await waiting(of, { kind: 'CORRECTION' }, asDivya)).data).toMatchObject([{ id, onlyOwner: true }]);
      expect(problems(await say(of, [id], 'APPROVED', undefined, asDivya))).toEqual(['This is your own record. Only the Owner can change it.']);
      expect((await ask(await worker(of), '23')).waitingFor).toEqual({ as: 'HR', name: 'Divya' });
    });

    it('shows the last 12 months, newest first', async () => {
      const who = await worker(await company());
      const [first, second] = [await ask(who, '22'), (clock('24 20:01'), await ask(who, '21'))];
      expect((await own(who)).data.map(({ id }) => id)).toEqual([second.id, first.id]);
      await prisma.hrCorrectionRequest.update({ where: { id: first.id }, data: { askedAt: new Date('2025-12-24T14:00:00Z') } });
      expect((await own(who)).data.map(({ id }) => id)).toEqual([second.id]);
    });
  });

  describe('deciding about a request', () => {
    it('yes corrects the day with the reason of the person, and the person reads who said it', async () => {
      const who = await worker(await company());
      await tap(who, '23 08:55');
      clock('24 20:00');
      const { id } = await askEnd(who, '23');
      clock('25 10:00');
      const { done, results: [line] } = await say(who.of, [id], 'APPROVED', 'Seen on the camera');
      expect(done).toBe(1);
      expect(line).toMatchObject({ employeeId: who.id, name: 'Asha', date: '2026-12-23', ok: true, problem: null, before: { checkOut: null, closedAt: india('23 18:00'), waiting: true }, after: { state: 'DONE', checkIn: india('23 08:55'), checkOut: india('23 19:05') } });
      const [correction] = await prisma.hrDayCorrection.findMany({ where: { employeeId: who.id } });
      expect(correction).toMatchObject({ kind: 'TIMES', checkIn: null, checkOut: new Date(india('23 19:05')), reason: 'The phone was empty', correctedById: who.of.hr.id });
      expect(await request(id)).toMatchObject({ status: 'APPROVED', comment: 'Seen on the camera', correctionId: correction.id, decidedById: who.of.hr.id });
      expect((await own(who)).data[0]).toMatchObject({ status: 'APPROVED', waitingFor: null, steps: [{ kind: 'SENT' }, { kind: 'APPROVED', at: india('25 10:00'), by: 'The Owner', as: 'OWNER', comment: 'Seen on the camera' }] });
      expect(await dayOf(who, '23')).toMatchObject({ request: null, waiting: false, day: { checkOut: india('23 19:05'), corrected: { times: { reason: 'The phone was empty', by: 'The Owner', request: { comment: 'Seen on the camera' } } } } });

      expect(await linesOf(who)).toEqual([{ action: 'REQUEST_APPROVED', reason: 'The phone was empty', changes: expect.arrayContaining([{ field: 'date', from: null, to: '2026-12-23' }, { field: 'comment', from: null, to: 'Seen on the camera' }]) }]);
      const [logged] = await prisma.auditLog.findMany({ where: { companyId: who.of.companyId, entityType: 'ATTENDANCE' } });
      expect(logged).toMatchObject({ userId: who.of.hr.id, newValues: { event: 'REQUEST_APPROVED' } });
    });

    it('a no is refused without a comment; with one, the app shows it and nothing on the day changes', async () => {
      const who = await worker(await company());
      await tap(who, '23 08:55');
      clock('24 20:00');
      const { id } = await askEnd(who, '23');
      const before = await dayOf(who, '23');
      for (const comment of [undefined, '']) expect(await refusal(say(who.of, [id], 'REJECTED', comment))).toBe('400 comment');
      expect(await say(who.of, [id], 'REJECTED', 'The shop closed at 6')).toEqual({ done: 1, results: [{ employeeId: who.id, name: 'Asha', date: '2026-12-23', ok: true, problem: null, before: null, after: null }] });
      expect((await own(who)).data[0]).toMatchObject({ status: 'REJECTED', steps: [{ kind: 'SENT' }, { kind: 'REJECTED', comment: 'The shop closed at 6', by: 'The Owner' }] });
      expect(await dayOf(who, '23')).toEqual({ ...before, request: null });
      expect(await linesOf(who)).toEqual([{ action: 'REQUEST_REJECTED', reason: 'The shop closed at 6', changes: [{ field: 'date', from: null, to: '2026-12-23' }, { field: 'askedCheckOut', from: null, to: expect.stringContaining('19:05') }] }]);
    });

    it('a yes that HR undoes later: the app says so, and it is no decision any more', async () => {
      const who = await worker(await company());
      await tap(who, '23 08:55');
      clock('24 20:00');
      const { id } = await askEnd(who, '23');
      await say(who.of, [id], 'APPROVED');
      expect(short(await decided(who.of, { kind: 'CORRECTION' }))).toEqual(['CORRECTION 23']);
      const { id: made } = await prisma.hrDayCorrection.findFirstOrThrow({ where: { employeeId: who.id } });
      clock('24 21:00');
      await as(who.of, (hr) => changes.undo(hr, made));
      expect((await own(who)).data[0]).toMatchObject({
        status: 'APPROVED', waitingFor: null,
        steps: [{ kind: 'SENT' }, { kind: 'APPROVED' }, { kind: 'UNDONE', at: india('24 21:00'), by: 'The Owner', as: 'OWNER', comment: null }],
      });
      expect((await decided(who.of)).data).toEqual([]);
      expect(short(await waiting(who.of, { kind: 'CHECK_OUT' }))).toEqual(['CHECK_OUT 23']);
    });

    it('a yes that somebody else keeps after a change still says who asked, who said yes and who kept it', async () => {
      const { of, asMeena } = await office();
      const who = await worker(of);
      const { id } = await ask(who, '23');
      await say(of, [id], 'APPROVED', 'Seen on the camera', asMeena);
      const answer = { asked: { checkIn: india('23 09:02'), checkOut: india('23 19:05') }, by: 'Meena', at: expect.stringContaining('2026-12-24T14:30:00'), comment: 'Seen on the camera' };
      await tap(who, '23 08:55', { arrives: '24 21:00' });
      const changed = (await dayOf(who, '23')).day.corrected!;
      expect(changed).toMatchObject({ lookAgain: 'NEW_CHECK_IN', times: { by: 'Meena', reason: 'The phone was empty', request: { ...answer, kept: false } } });
      clock('24 21:05');
      await as(of, (hr) => changes.keep(hr, changed.times!.id));
      const kept = (await dayOf(who, '23')).day.corrected!;
      expect(kept).toMatchObject({ lookAgain: null, times: { by: 'The Owner', at: india('24 21:05'), reason: 'The phone was empty', request: { ...answer, kept: true } } });
      expect(kept.times!.id).not.toBe(changed.times!.id);
      // HR wrote nothing when it kept them: the words are those of the person.
      expect((await decided(of)).data).toMatchObject([
        { kind: 'DAY', by: 'The Owner', decision: 'CORRECTED', comment: null, request: { id, reason: 'The phone was empty' }, times: answer.asked },
        { kind: 'CORRECTION', by: 'Meena', decision: 'APPROVED', comment: 'Seen on the camera', request: { id } },
      ]);
      // What HR types itself never came from the person.
      clock('24 21:06');
      await correct(who, '23', { kind: 'TIMES', checkIn: '09:10', checkOut: '18:00' });
      expect((await dayOf(who, '23')).day.corrected!.times).toMatchObject({ reason: 'Seen at work', request: null });
      expect((await decided(of)).data[0]).toMatchObject({ kind: 'DAY', comment: 'Seen at work', request: null });
    });

    it('after a yes was undone, the same times and words typed by HR are those of HR', async () => {
      const who = await worker(await company());
      const { id } = await ask(who, '23');
      await say(who.of, [id], 'APPROVED', 'Seen on the camera');
      const { times } = (await dayOf(who, '23')).day.corrected!;
      clock('24 20:05');
      await as(who.of, (hr) => changes.undo(hr, times!.id));
      clock('24 20:10');
      await correct(who, '23', { kind: 'TIMES', checkIn: '09:02', checkOut: '19:05' }, times!.reason);
      expect((await dayOf(who, '23')).day.corrected!.times).toMatchObject({ reason: times!.reason, checkIn: times!.checkIn, checkOut: times!.checkOut, request: null });
      expect((await decided(who.of)).data).toMatchObject([{ kind: 'DAY', decision: 'CORRECTED', comment: times!.reason, request: null }]);
    });

    it('yes works on the day as it is now, and the answer says what it became', async () => {
      const who = await worker(await company());
      await tap(who, '23 08:55');
      clock('24 20:00');
      const { id } = await askEnd(who, '23');
      // In the meantime HR typed another end and a later check-in.
      await correct(who, '23', { kind: 'TIMES', checkIn: '09:30', checkOut: '17:00' });
      clock('24 20:05');
      const { results: [{ before, after }] } = await say(who.of, [id], 'APPROVED');
      expect(before).toMatchObject({ checkIn: india('23 09:30'), checkOut: india('23 17:00') });
      expect(after).toMatchObject({ checkOut: india('23 19:05') });
      const { day } = await dayOf(who, '23');
      expect(day).toMatchObject({ checkIn: after!.checkIn, checkOut: after!.checkOut });
      // The check-in is still the one of HR, and nobody says that the person asked for it.
      expect(day.corrected!.times).toMatchObject({ checkIn: india('23 09:30'), checkOut: india('23 19:05'), request: { asked: { checkIn: null, checkOut: india('23 19:05') } } });
    });

    it('a yes that would mean other hours than the person asked for is refused', async () => {
      const who = await worker(await company());
      const { id } = await ask(who, '23', { checkIn: '08:00', checkOut: '09:00' });
      // On a night shift, "09:00" is the next morning.
      await as(who.of, (hr) => roster.changeDays(hr, { employeeIds: [who.id], from: '2026-12-23', to: '2026-12-23', change: 'SHIFT', shiftId: who.of.night, reason: 'Worked the night' }));
      const { done, results: [{ problem }] } = await say(who.of, [id], 'APPROVED');
      expect([done, problem]).toEqual([0, expect.any(String)]);
      expect(await request(id)).toMatchObject({ status: 'WAITING', correctionId: null });
      expect(await prisma.hrDayCorrection.count({ where: { employeeId: who.id } })).toBe(0);
      expect((await say(who.of, [id], 'REJECTED', 'Ask again')).done).toBe(1);
    });

    it('the automatic end cannot be confirmed before the request is decided', async () => {
      const who = await worker(await company());
      await tap(who, '23 08:55');
      clock('24 20:00');
      const { id } = await askEnd(who, '23');
      expect(problems(await confirm(who, '23'))).toEqual(['This person has asked for a correction of this day. Decide the request first.']);
      await say(who.of, [id], 'REJECTED', 'The shop closed at 6');
      expect(problems(await confirm(who, '23'))).toEqual([null]);
    });

    it('a day cannot be kept as it is before the request is decided', async () => {
      const who = await worker(await company());
      await prisma.hrHoliday.create({ data: { companyId: who.of.companyId, date: new Date('2026-12-23'), name: 'Local holiday', kind: 'FESTIVAL', allShops: true } });
      await way(who, 'HR_MARKS', '20');
      await as(who.of, (hr) => roster.changeDays(hr, { employeeIds: [who.id], from: '2026-12-23', to: '2026-12-23', change: 'SHIFT', shiftId: who.of.day, reason: 'Needed' }));
      const { id } = await ask(who, '23');
      const keepDay = async () => {
        const { seen } = await dayOf(who, '23');
        return as(who.of, (hr) => changes.keepDay(hr, { employeeId: who.id, date: '2026-12-23' }, { reason: 'Nobody worked', seen }));
      };
      await expect(keepDay()).rejects.toThrow('This person has asked for a correction of this day. Decide the request first.');
      await say(who.of, [id], 'REJECTED', 'The shop was closed');
      expect(await keepDay()).toEqual({ ok: true });
      expect((await dayOf(who, '23')).day).toMatchObject({ state: 'FREE', first: 'HOLIDAY', kept: { reason: 'Nobody worked' } });
    });

    it('nobody decides twice, about their own, or about what is not there', async () => {
      const { of, meena, asMeena } = await office();
      const [asha, elsewhere] = [await worker(of), await worker(await company())];
      const [hers, own1, theirs] = [await ask(asha, '23'), await ask(meena, '23'), await ask(elsewhere, '23')];
      const { done, results } = await say(of, [hers.id, own1.id, theirs.id, randomUUID()], 'APPROVED', undefined, asMeena);
      const notFound = { employeeId: '', name: '', date: '', ok: false, problem: 'This request was not found. Load the page again.', before: null, after: null };
      expect([done, results.map(({ ok }) => ok)]).toEqual([1, [true, false, false, false]]);
      expect(results[1]).toMatchObject({ name: 'Meena', problem: expect.stringContaining('Owner') });
      expect(results.slice(2)).toEqual([notFound, notFound]);
      expect(problems(await say(of, [hers.id], 'REJECTED', 'No'))).toEqual(['Already decided by someone else.']);
      expect((await say(of, [own1.id], 'APPROVED')).done).toBe(1);
      expect((await request(theirs.id)).status).toBe('WAITING');
    });

    it('two people at the same moment: one of them decides', async () => {
      const who = await worker(await company());
      const { id } = await ask(who, '23');
      const both = await Promise.all([0, 1, 2, 3].map((n) => say(who.of, [id], n % 2 ? 'APPROVED' : 'REJECTED', `Call ${n}`)));
      expect(both.map(({ done }) => done).sort()).toEqual([0, 0, 0, 1]);
      expect(await prisma.hrDayCorrection.count({ where: { employeeId: who.id } })).toBe((await request(id)).status === 'APPROVED' ? 1 : 0);
      expect(await linesOf(who)).toHaveLength(1);
    });

    it('many at once, with a line for each; several of a person are written down one by one', async () => {
      const of = await company();
      const people = [await worker(of), await worker(of, { name: 'Bala' })];
      const ids = [(await ask(people[0], '21')).id, (await ask(people[1], '22')).id, (await ask(people[0], '23', { checkIn: '09:02' })).id];
      const { done, results } = await say(of, [...ids, ids[0]], 'APPROVED', 'All right');
      expect([done, results.map(({ name, date }) => `${name} ${date.slice(8)}`)]).toEqual([3, ['Asha 21', 'Bala 22', 'Asha 23']]);
      // Both were written at the same moment, so either can come first.
      expect((await linesOf(people[0])).map(({ changes: all }) => all[0].to).sort()).toEqual(['2026-12-21', '2026-12-23']);
    });

    it('a request for a day that is too old can only be rejected', async () => {
      const who = await worker(await company());
      const { id } = await ask(who, '23');
      at('2027-02-01T06:00:00Z');
      expect(await waiting(who.of)).toMatchObject({ data: expect.arrayContaining([expect.objectContaining({ id, kind: 'CORRECTION', date: '2026-12-23', day: null, alone: 'TOO_OLD' })]) });
      expect((await say(who.of, [id], 'APPROVED')).done).toBe(0);
      expect((await say(who.of, [id], 'REJECTED', 'Too late')).done).toBe(1);
    });

    it('stays with HR when the login is blocked or the person has left', async () => {
      const [asha, bala] = [await worker(await company()), await worker(await company(), { name: 'Bala' })];
      const [a, b] = [await ask(asha, '23'), await ask(bala, '23')];
      await prisma.companyMembership.updateMany({ where: { userId: asha.userId }, data: { status: 'SUSPENDED' } });
      await prisma.employee.update({ where: { id: bala.id }, data: { userId: null, exitDate: new Date('2026-12-23') } });
      for (const [who, id] of [[asha, a.id], [bala, b.id]] as const) {
        expect((await waiting(who.of, { kind: 'CORRECTION' })).data.map((line) => line.id)).toEqual([id]);
        expect((await say(who.of, [id], 'APPROVED')).done).toBe(1);
      }
    });
  });

  it('a day with one missed half waits, in the list and in the number, until HR sets the result', async () => {
    const of = await company();
    const who = await worker(of);
    await worked(who, '23', ['08:55', '13:30']);
    clock('24 08:00');
    const [list, { total }] = [await waiting(of), await counts(of)];
    const isIt = ({ kind, date }: Approval) => kind === 'DAY' && date === '2026-12-23';
    expect(list.data.filter(isIt)).toHaveLength(1);
    await correct(who, '23', { kind: 'RESULT', first: 'PRESENT', second: 'ABSENT' });
    expect((await waiting(of)).data.filter(isIt)).toEqual([]);
    expect((await counts(of)).total).toBe(total - 1);
  });

  describe('the list of what waits', () => {
    /** Every day so far is settled, so that only what a test adds waits. */
    async function settled(of: Company, people: Pick<Worker, 'id'>[], [from, to]: [string, string]) {
      const days: { employeeId: string; date: string }[] = [];
      for (let day = Date.parse(from); day <= Date.parse(to); day += 24 * 3600_000) for (const { id } of people) days.push({ employeeId: id, date: new Date(day).toISOString().slice(0, 10) });
      for (let start = 0; start < days.length; start += 200) await as(of, (hr) => changes.correct(hr, { days: days.slice(start, start + 200), change: PRESENT, reason: 'Settled', preview: false }));
    }

    it('gives a day lines of one kind, sorts by the longest wait, and the counts agree', async () => {
      const of = await company();
      const [asha, bala] = [await worker(of), await worker(of, { name: 'Bala' })];
      clock('19 12:00');
      await settled(of, [asha, bala], ['2026-11-01', '2026-12-18']);
      // 19: closed automatically. 20: outside the shop, and never went. 21: outside, with a request. 22: nobody came. 23: worked.
      await tap(asha, '19 08:55');
      await tap(asha, '20 08:55', { location: AWAY });
      const { punch } = await tap(asha, '21 08:55', { location: AWAY });
      await worked(asha, '23');
      await worked(asha, '24');
      for (const day of ['19', '20', '21', '22', '23', '24']) await worked(bala, day);
      clock('24 20:00');
      const sent = await askEnd(asha, '21');

      const list = await waiting(of);
      expect(short(list)).toEqual(['CHECK_OUT 19', 'CHECK_IN 20', 'DAY 22', 'CORRECTION 21']);
      expect(list.data.map(({ kind, since }) => [kind, since])).toEqual(expect.arrayContaining([['CHECK_IN', india('20 08:55')], ['DAY', india('24 00:00')], ['CORRECTION', india('24 20:00')]]));
      expect(list.data.find(({ kind }) => kind === 'CORRECTION')).toMatchObject({
        id: sent.id, employeeId: asha.id, name: 'Asha', shop: { id: of.main, name: 'Main' }, date: '2026-12-21', onlyOwner: false, alone: null, punchId: null, phone: null,
        request: { id: sent.id, asked: sent.asked, recorded: sent.recorded }, day: { date: '2026-12-21', punches: [{ id: punch.id }] },
      });
      expect(list.data.find(({ kind }) => kind === 'CHECK_OUT')).toMatchObject({ alone: null, forgotten: 1, day: { closedAt: india('19 18:00') } });
      expect(await counts(of)).toEqual({ total: 4, kinds: { CORRECTION: 1, CHECK_IN: 1, CHECK_OUT: 1, DAY: 1, EXTRA_TIME: 0, HOLIDAY_WORK: 0, LEAVE: 0, PERMISSION: 0, AFTER_LOCK: 0, NEW_PHONE: 0, NOTICE: 0 }, forOwner: 0, withManagers: 0, extra: false });
      for (const kind of ['CORRECTION', 'CHECK_IN', 'CHECK_OUT', 'DAY', 'NEW_PHONE'] as const) expect(short(await waiting(of, { kind }))).toEqual(short(list).filter((line) => line.startsWith(kind)));

      // The same days as in the month of the attendance page.
      const month = await as(of, (hr) => attendance.ofMonth(hr, { month: '2026-12' }));
      expect(list.data.map(({ date }) => date).sort()).toEqual(month.data.flatMap(({ days }) => days.filter((day) => day.waiting).map(({ date }) => date)).sort());

      // What is decided goes away, and what was behind it comes.
      await say(of, [sent.id], 'REJECTED', 'Not so');
      await decide(of, [list.data.find(({ kind }) => kind === 'CHECK_IN')!.punchId!], 'ACCEPTED');
      expect(short(await waiting(of)).sort()).toEqual(['CHECK_IN 21', 'CHECK_OUT 19', 'CHECK_OUT 20', 'DAY 22']);
    });

    it('comes in pages without gaps', async () => {
      const of = await company();
      const people = [await worker(of), await worker(of, { name: 'Bala' })];
      const all = await waiting(of);
      expect(all.data.length).toBe(100);
      const read: Approval[] = [];
      let cursor: string | undefined;
      do {
        const page = await waiting(of, { take: 37, cursor });
        read.push(...page.data);
        expect(page.meta.hasMore).toBe(page.meta.nextCursor !== null);
        cursor = page.meta.nextCursor ?? undefined;
      } while (cursor);
      expect(read.length).toBe((await counts(of)).total);
      expect(new Set(read.map(({ kind, id }) => `${kind} ${id}`)).size).toBe(read.length);
      expect(read.slice(0, 100)).toEqual(all.data);
      expect(new Set(read.map(({ employeeId }) => employeeId))).toEqual(new Set(people.map(({ id }) => id)));
      expect((await waiting(of, { cursor: '2030-01-01T00:00:00.000Z|DAY|7c0e6d2a-1111-4222-8333-944444444444:2026-12-24' })).data).toEqual([]);
    });

    it('goes back to the first day of last month', async () => {
      const of = await company();
      await worker(of);
      const days = (await waiting(of)).data.map(({ date }) => date).sort();
      expect(days[0]).toBe('2026-11-01');
      clock('31 23:59');
      expect((await waiting(of)).data.map(({ date }) => date).sort()[0]).toBe('2026-11-01');
      at('2026-12-31T18:31:00Z');
      expect((await waiting(of)).data.map(({ date }) => date).sort()[0]).toBe('2026-12-01');
    });

    it('is of a shop by the home shop of today, and the number with it', async () => {
      const of = await company();
      const [asha, bala] = [await worker(of), await worker(of, { name: 'Bala', shopId: of.second })];
      const names = async (shopId?: string) => [[...new Set((await waiting(of, { shopId })).data.map(({ name }) => name))], (await counts(of, shopId)).total];
      const [[, all], [, main], [, second]] = [await names(), await names(of.main), await names(of.second)];
      expect((await names(of.main))[0]).toEqual(['Asha']);
      expect((await names(of.second))[0]).toEqual(['Bala']);
      expect(all).toBe((main as number) + (second as number));
      expect(await names('none')).toEqual([[], 0]);
      expect((await waiting(of, { shopId: of.second })).data[0]).toMatchObject({ employeeId: bala.id, shop: { name: 'Second' } });
      expect(asha.id).not.toBe(bala.id);
    });

    it('a new phone waits until HR approves it or signs it out', async () => {
      const { of, meena, asMeena } = await office();
      const [asha, bala] = [await worker(of), await worker(of, { name: 'Bala' })];
      // The first phone is approved by itself; the second one waits.
      for (const who of [asha, bala, meena]) {
        await own(who);
        const device = `${who.device}-new`;
        await prisma.session.create({ data: { userId: who.userId, refreshHash: 'x', client: 'hr-app', deviceId: device, activeCompanyId: of.companyId, createdAt: new Date('2020-01-01'), expiresAt: new Date('2030-01-01') } });
        await own({ ...who, device });
      }
      const list = await waiting(of, { kind: 'NEW_PHONE' }, asMeena);
      expect(list.data.map(({ name, onlyOwner }) => [name, onlyOwner]).sort()).toEqual([['Asha', false], ['Bala', false], ['Meena', true]]);
      const [first] = list.data;
      expect(first).toMatchObject({ date: null, day: null, since: india('24 20:00'), phone: { name: 'Vivo Y18', old: { name: 'Vivo Y18' }, firstSeenAt: india('24 20:00') } });
      expect((await waiting(of, { kind: 'NEW_PHONE' })).data.map(({ onlyOwner }) => onlyOwner)).toEqual([false, false, false]);
      expect((await counts(of)).kinds.NEW_PHONE).toBe(3);

      // Somebody whose pay is hidden from HR, and a login that sees salaries: only the Owner.
      await prisma.employee.update({ where: { id: asha.id }, data: { payHiddenAt: new Date() } });
      await prisma.companyMembership.updateMany({ where: { userId: bala.userId }, data: { seesPay: true, isHr: true } });
      expect((await waiting(of, { kind: 'NEW_PHONE' }, asMeena)).data.map(({ onlyOwner }) => onlyOwner)).toEqual([true, true, true]);
      for (const line of (await waiting(of, { kind: 'NEW_PHONE' }, asMeena)).data) expect(await refusal(as(of, (hr) => phones.approve(hr, line.employeeId, line.phone!.id), asMeena))).toMatch(/^403 (OWNER_ONLY|PAY_HIDDEN|OWN_RECORD)$/);

      const phoneOf = (who: Worker) => list.data.find(({ employeeId }) => employeeId === who.id)!.phone!.id;
      await as(of, (hr) => phones.approve(hr, asha.id, phoneOf(asha)));
      await as(of, (hr) => phones.signOut(hr, bala.id, phoneOf(bala)));
      expect((await waiting(of, { kind: 'NEW_PHONE' })).data.map(({ name }) => name)).toEqual(['Meena']);
      expect((await decided(of, { kind: 'NEW_PHONE' })).data.map(({ name, decision, by, phoneName }) => [name, decision, by, phoneName]).sort()).toEqual([['Asha', 'APPROVED', 'The Owner', 'Vivo Y18'], ['Bala', 'SIGNED_OUT', 'The Owner', 'Vivo Y18']]);
      await prisma.employee.update({ where: { id: meena.id }, data: { isActive: false } });
      expect((await counts(of)).kinds.NEW_PHONE).toBe(0);
    });

    it('a check-in from the list is decided once: a later answer changes nothing unless HR means to change it', async () => {
      const of = await company();
      const who = await worker(of);
      const { punch } = await tap(who, '24 08:55', { location: AWAY });
      const stateOf = async () => (await dayOf(who, '24')).day.punches[0].state;
      expect((await decide(of, [punch.id], 'REJECTED', 'Not at the shop', true)).done).toBe(1);
      for (const verdict of ['ACCEPTED', 'REJECTED'] as const) expect(problems(await decide(of, [punch.id], verdict, 'x', true))).toEqual(['Already decided by someone else.']);
      expect(await stateOf()).toBe('REJECTED');
      expect(await prisma.hrPunchDecision.count({ where: { punchId: punch.id } })).toBe(1);
      expect((await decide(of, [punch.id], 'ACCEPTED')).done).toBe(1);
      expect(await stateOf()).not.toBe('REJECTED');
    });

    it('somebody who does not agree to the privacy notice and checks in by phone waits until HR enters another way', async () => {
      const { of, meena, asMeena } = await office();
      const [asha, bala, chitra] = [await worker(of), await worker(of, { name: 'Bala' }), await worker(of, { name: 'Chitra' })];
      const list = async (more?: Partial<RequestUser>) => (await waiting(of, { kind: 'NOTICE' }, more)).data;
      const { id } = await notice(of);
      expect(await list()).toEqual([]);
      for (const [who, time] of [[asha, '23 09:00'], [meena, '22 09:00'], [bala, '20 09:00']] as const) await notAgreed(who, id, time);
      await notAgreed(chitra, id, '21 09:00', 'READ');
      await way(bala, 'HR_MARKS', '24');
      const lines = await list(asMeena);
      expect(lines.map(({ name, since, onlyOwner }) => [name, since, onlyOwner])).toEqual([['Meena', india('22 09:00'), true], ['Asha', india('23 09:00'), false]]);
      expect(lines[1]).toMatchObject({ id: asha.id, employeeId: asha.id, kind: 'NOTICE', date: null, day: null, phone: null, request: null, punchId: null });
      expect((await counts(of)).kinds.NOTICE).toBe(2);
      expect((await decided(of, { kind: 'NOTICE' })).data).toEqual([]);

      // Another way that begins later is enough, and an answer after it counts instead.
      await way(asha, 'HR_MARKS', '26');
      await notAgreed(meena, id, '24 19:00', 'READ');
      expect(await list()).toEqual([]);
      await notAgreed(chitra, id, '24 19:30');
      expect((await list()).map(({ name }) => name)).toEqual(['Chitra']);
      // A new notice asks everybody again.
      await notice(of, 2);
      expect(await list()).toEqual([]);
    });

    it('a check-out that the company leaves open waits as a day that is not complete, from the day of the setting on', async () => {
      const of = await company({ attendanceFrom: '2026-12-15' });
      const [who, night] = [await worker(of), await worker(of, { name: 'Night', shiftId: of.night })];
      await setting(of, 'FORGOTTEN_CHECK_OUT', 'LEAVE_OPEN', '22');
      for (const day of ['21', '22']) await tap(who, `${day} 08:55`);
      for (const day of ['21', '22']) await tap(night, `${day} 21:55`);
      clock('23 12:00');
      const lines = (await waiting(of)).data.filter(({ date }) => date! >= '2026-12-21' && date! <= '2026-12-22');
      const kinds = (of: Worker) => lines.filter(({ employeeId }) => employeeId === of.id).map(({ kind, date, day }) => [kind, date!.slice(8), day!.state, day!.closedAt]);
      expect(kinds(who)).toEqual([['CHECK_OUT', '21', 'DONE', india('21 18:00')], ['DAY', '22', 'NOT_COMPLETE', null]]);
      expect(kinds(night)).toEqual([['CHECK_OUT', '21', 'DONE', india('22 06:00')], ['DAY', '22', 'NOT_COMPLETE', null]]);
      await correct(who, '22', { kind: 'TIMES', checkOut: '18:10' });
      expect((await dayOf(who, '22')).day).toMatchObject({ state: 'DONE', checkOut: india('22 18:10'), waitingForHr: false });
    });

    it('says how much of it waits for the Owner alone, and shows exactly that', async () => {
      const { of, meena, asMeena } = await office({ attendanceFrom: '2026-12-15' });
      const asha = await worker(of);
      const all = async (more?: Partial<RequestUser>) => (await waiting(of, {}, more)).data;
      const theirs = async (more?: Partial<RequestUser>) => {
        const { data } = await waiting(of, { forOwner: 'true' }, more);
        expect((await counts(of, undefined, more)).forOwner).toBe(data.length);
        return new Set(data.map(({ name, kind }) => `${name} ${kind}`));
      };
      expect(await theirs()).toEqual(new Set(['Meena DAY']));
      expect(await theirs(asMeena)).toEqual(new Set(['Meena DAY']));
      expect((await waiting(of, { forOwner: 'true' })).data).toHaveLength((await all()).filter(({ employeeId }) => employeeId === meena.id).length);

      // Ravi works for HR too and can decide about Meena. For a phone of somebody whose pay is hidden nobody but the Owner can.
      const ravi = await account('Ravi', RoleName.STAFF, of.companyId, { isHr: true });
      expect(await theirs()).toEqual(new Set());
      expect(await theirs(asMeena)).toEqual(new Set(['Meena DAY']));
      await own(asha);
      await newPhone(asha, 'Moto G');
      expect(await theirs()).toEqual(new Set());
      await prisma.employee.update({ where: { id: asha.id }, data: { payHiddenAt: new Date() } });
      expect(await theirs()).toEqual(new Set(['Asha NEW_PHONE']));
      await prisma.companyMembership.updateMany({ where: { userId: ravi }, data: { workEndedAt: new Date(Date.now() - 1000) } });
      expect(await theirs()).toEqual(new Set(['Meena DAY', 'Asha NEW_PHONE']));

      // Nobody works for HR: everything is the Owner's anyway, and the number says nothing.
      await prisma.companyMembership.updateMany({ where: { userId: meena.userId }, data: { isHr: false } });
      expect(await theirs()).toEqual(new Set());
      expect((await counts(of)).total).toBeGreaterThan(0);
    });

    it("HR sees that their own days wait for the Owner, and they count in the number", async () => {
      const { of, meena, asMeena } = await office();
      await worker(of);
      const only = (lines: Approval[]) => new Set(lines.map(({ name, onlyOwner }) => `${name} ${onlyOwner}`));
      expect(only((await waiting(of, {}, asMeena)).data)).toEqual(new Set(['Asha false', 'Meena true']));
      expect(only((await waiting(of)).data)).toEqual(new Set(['Asha false', 'Meena false']));
      expect(await counts(of, undefined, asMeena)).toEqual(await counts(of));
      expect(meena.id).toBeTruthy();
    });

    it('is only for the Owner and HR once there is an HR role', async () => {
      const { of } = await office();
      const admin: Partial<RequestUser> = { id: randomUUID(), role: RoleName.ADMIN };
      expect([await refusal(waiting(of, {}, admin)), await refusal(counts(of, undefined, admin)), await refusal(say(of, [randomUUID()], 'APPROVED', undefined, admin))]).toEqual(Array(3).fill('403 PEOPLE_READ_ONLY'));
    });

    it('from the fourth forgotten check-out of a month, and with two times, a line stands alone', async () => {
      const of = await company();
      const who = await worker(of);
      for (const day of ['14', '15', '16', '17']) await tap(who, `${day} 08:55`);
      // Sent much later: a second time for the 17th.
      await tap(who, '17 21:00', { kind: 'OUT', arrives: '18 07:00' });
      await tap(who, '18 08:55');
      clock('20 12:00');
      const lines = (await waiting(of, { kind: 'CHECK_OUT' })).data;
      const said = Object.fromEntries(lines.map(({ date, forgotten, alone }) => [date!.slice(8), [forgotten, alone]]));
      for (const day of ['14', '15', '16']) expect(said[day]).toEqual([Number(day) - 13, null]);
      // The list and the call to confirm many at once agree.
      const many = await as(of, (hr) => changes.confirm(hr, { days: lines.map(({ date, day }) => ({ employeeId: who.id, date: date!, time: day!.closedAt! })) }));
      expect(many.results.map(({ ok }) => ok)).toEqual(lines.map(({ alone }) => alone === null));
    });
  });

  describe('what was decided', () => {
    it('comes from every kind of decision, newest first, with who, when and why', async () => {
      const of = await company();
      const [asha, night] = [await worker(of), await worker(of, { name: 'Night', shiftId: of.night })];
      await tap(asha, '20 08:55');
      const { punch } = await tap(night, '21 22:05', { location: AWAY });
      const late = await tap(night, '22 05:55', { kind: 'OUT', location: AWAY });
      clock('24 10:00'); await decide(of, [punch.id], 'ACCEPTED');
      clock('24 10:01'); await decide(of, [late.punch.id], 'REJECTED', 'Not at the shop');
      clock('24 10:02'); await confirm(asha, '20');
      clock('24 10:03'); await correct(asha, '22', ABSENT);
      clock('24 10:04'); await correct(asha, '23', { kind: 'TIMES', checkIn: '09:00', checkOut: '18:00' });
      const [yes, no] = [await ask(asha, '19'), await ask(asha, '18')];
      clock('24 10:05'); await say(of, [yes.id], 'APPROVED');
      clock('24 10:06'); await say(of, [no.id], 'REJECTED', 'Not so');

      const { data, meta } = await decided(of);
      expect(meta).toEqual({ nextCursor: null, limit: 100, hasMore: false });
      expect(data.map(({ kind, decision, name, date, comment, at: when }) => [kind, decision, name, date?.slice(8), comment, when])).toEqual([
        ['CORRECTION', 'REJECTED', 'Asha', '18', 'Not so', india('24 10:06')],
        ['CORRECTION', 'APPROVED', 'Asha', '19', null, india('24 10:05')],
        ['DAY', 'CORRECTED', 'Asha', '23', 'Seen at work', india('24 10:04')],
        ['DAY', 'CORRECTED', 'Asha', '22', 'Seen at work', india('24 10:03')],
        ['CHECK_OUT', 'CONFIRMED', 'Asha', '20', null, india('24 10:02')],
        // The morning after belongs to the shift of the evening before.
        ['CHECK_IN', 'REJECTED', 'Night', '21', 'Not at the shop', india('24 10:01')],
        ['CHECK_IN', 'ACCEPTED', 'Night', '21', null, india('24 10:00')],
      ]);
      expect(new Set(data.map(({ by }) => by))).toEqual(new Set(['The Owner']));
      expect(data[0].request).toMatchObject({ id: no.id, reason: 'The phone was empty' });
      expect(data[2].times).toEqual({ checkIn: india('23 09:00'), checkOut: india('23 18:00') });
      expect(data[3].result).toEqual({ first: 'ABSENT', second: 'ABSENT' });
      expect(data[4].times).toEqual({ checkIn: null, checkOut: india('20 18:00') });
      expect(data[5].punch).toEqual({ kind: 'OUT', time: india('22 05:55') });

      // An undone correction is no decision any more; a request that was taken back never was one.
      const { id: undone } = await prisma.hrDayCorrection.findFirstOrThrow({ where: { employeeId: asha.id, date: new Date('2026-12-22') } });
      await as(of, (hr) => changes.undo(hr, undone));
      await cancel(asha, (await ask(asha, '21')).id);
      expect(short(await decided(of))).toEqual(['CORRECTION 18', 'CORRECTION 19', 'DAY 23', 'CHECK_OUT 20', 'CHECK_IN 21', 'CHECK_IN 21']);
      expect(short(await decided(of, { kind: 'DAY' }))).toEqual(['DAY 23']);
    });

    it('has the days that HR left as they are, also in one page with the corrections of the same moment', async () => {
      const of = await company();
      const people = [await worker(of), await worker(of, { name: 'Bala' }), await worker(of, { name: 'Chitra' })];
      await prisma.hrHoliday.create({ data: { companyId: of.companyId, date: new Date('2026-12-23'), name: 'Local holiday', kind: 'FESTIVAL', allShops: true } });
      for (const who of people) await way(who, 'HR_MARKS', '20');
      await as(of, (hr) => roster.changeDays(hr, { employeeIds: people.map(({ id }) => id), from: '2026-12-23', to: '2026-12-23', change: 'SHIFT', shiftId: of.day, reason: 'Needed' }));
      const { total } = await counts(of);
      for (const who of people) {
        const { seen } = await dayOf(who, '23');
        await as(of, (hr) => changes.keepDay(hr, { employeeId: who.id, date: '2026-12-23' }, { reason: 'Shop was closed', seen }));
        await correct(who, '22', PRESENT);
      }
      // Two days of each of them wait no longer.
      expect((await counts(of)).total).toBe(total - 6);
      const all = (await decided(of)).data;
      expect(all.map(({ decision }) => decision).sort()).toEqual(['CORRECTED', 'CORRECTED', 'CORRECTED', 'KEPT', 'KEPT', 'KEPT']);
      expect(all.find(({ decision }) => decision === 'KEPT')).toMatchObject({ kind: 'DAY', date: '2026-12-23', by: 'The Owner', comment: 'Shop was closed', at: india('24 20:00'), times: null, result: null });
      expect((await decided(of, { kind: 'CHECK_OUT' })).data).toEqual([]);
      const read: DecidedDto[] = [];
      let cursor: string | undefined;
      do {
        const page = await decided(of, { take: 2, cursor, kind: 'DAY' });
        read.push(...page.data);
        cursor = page.meta.nextCursor ?? undefined;
      } while (cursor);
      expect(read).toEqual(all);
    });

    it('comes in pages without gaps, also where many were decided in one moment', async () => {
      const of = await company();
      const people = [await worker(of), await worker(of, { name: 'Bala' }), await worker(of, { name: 'Chitra' })];
      for (const who of people) for (const day of ['19', '20', '21']) await tap(who, `${day} 08:55`, { location: day === '21' ? AWAY : AT_MAIN });
      clock('24 10:00');
      for (const who of people) {
        const { id } = await ask(who, '18');
        await say(of, [id], 'APPROVED');
        await as(of, (hr) => changes.confirm(hr, { days: ['19', '20'].map((day) => ({ employeeId: who.id, date: `2026-12-${day}`, time: india(`${day} 18:00`) })) }));
        await as(of, (hr) => changes.correct(hr, { days: ['22', '23'].map((day) => ({ employeeId: who.id, date: `2026-12-${day}` })), change: PRESENT, reason: 'Seen', preview: false }));
      }
      await decide(of, (await prisma.hrPunch.findMany({ where: { companyId: of.companyId, marks: { has: 'OUTSIDE' } } })).map(({ id }) => id), 'ACCEPTED');
      const all = (await decided(of)).data;
      expect(all).toHaveLength(18);
      for (const kind of [undefined, 'CHECK_OUT', 'DAY'] as const) {
        const read: DecidedDto[] = [];
        let cursor: string | undefined;
        do {
          const page = await decided(of, { take: 4, cursor, kind });
          read.push(...page.data);
          cursor = page.meta.nextCursor ?? undefined;
        } while (cursor);
        expect(read).toEqual(all.filter((line) => !kind || line.kind === kind));
      }
    });

    it('keeps every answer about a new phone, also once the phone is replaced or used again', async () => {
      const of = await company();
      const asha = await worker(of);
      await own(asha);
      const phonesDecided = async () => (await decided(of, { kind: 'NEW_PHONE' })).data.map(({ name, decision, by, phoneName, at: when }) => [name, decision, by, phoneName, when]);
      const second = await newPhone(asha, 'Redmi 9');
      clock('24 20:01'); await as(of, (hr) => phones.approve(hr, asha.id, second));
      const third = await newPhone(asha, 'Nokia G42');
      clock('24 20:02'); await as(of, (hr) => phones.approve(hr, asha.id, third));
      const said = [['Asha', 'APPROVED', 'The Owner', 'Nokia G42', india('24 20:02')], ['Asha', 'APPROVED', 'The Owner', 'Redmi 9', india('24 20:01')]];
      expect(await phonesDecided()).toEqual(said);

      // The end of a phone in use, and one that the setting lets in, are no answers.
      clock('24 20:03'); await as(of, (hr) => phones.signOut(hr, asha.id, third));
      await prisma.hrCompanyRule.create({ data: { companyId: of.companyId, key: 'NEW_PHONE', value: 'ACCEPT', validFrom: new Date('2026-12-01'), reason: 'x', setById: of.hr.id } });
      expect((await prisma.staffPhone.findUniqueOrThrow({ where: { id: await newPhone(asha, 'Moto G') } })).state).toBe('APPROVED');
      expect(await phonesDecided()).toEqual(said);

      // An Owner with a staff record says yes to their own phone.
      const owner = await worker(of, { name: 'Ravi', role: RoleName.OWNER });
      await own(owner);
      const theirs = await newPhone(owner, 'Pixel 9');
      clock('24 20:04'); await as(of, (hr) => phones.approve(hr, owner.id, theirs), { id: owner.userId });
      expect(await phonesDecided()).toEqual([['Ravi', 'APPROVED', 'Ravi', 'Pixel 9', india('24 20:04')], ...said]);
      const read: string[] = [];
      for (let cursor: string | undefined, more = true; more;) {
        const page = await decided(of, { kind: 'NEW_PHONE', take: 1, cursor });
        read.push(page.data[0].phoneName!);
        [cursor, more] = [page.meta.nextCursor ?? undefined, page.meta.hasMore];
      }
      expect(read).toEqual(['Pixel 9', 'Nokia G42', 'Redmi 9']);
    });

    it('is of the last 30 days, and of a shop', async () => {
      const of = await company();
      const [asha, bala] = [await worker(of), await worker(of, { name: 'Bala', shopId: of.second })];
      await correct(asha, '01', PRESENT);
      await correct(bala, '02', PRESENT);
      expect((await decided(of, { shopId: of.second })).data.map(({ name }) => name)).toEqual(['Bala']);
      expect((await decided(of, { shopId: 'none' })).data).toEqual([]);
      at(Date.parse(india('24 20:00')) + 30 * 24 * 3600_000);
      expect((await decided(of)).data).toHaveLength(2);
      at(Date.parse(india('24 20:00')) + 30 * 24 * 3600_000 + 1);
      expect((await decided(of)).data).toHaveLength(0);
    });
  });

  describe('company separation and the database', () => {
    it('no list shows anything of another company', async () => {
      const [a, b] = [await company(), await company()];
      const who = await worker(b);
      const { id } = await ask(who, '23');
      await correct(who, '22', PRESENT);
      expect([(await waiting(a)).data, (await decided(a)).data, (await counts(a)).total]).toEqual([[], [], 0]);
      expect((await waiting(b, { shopId: a.main })).data).toEqual([]);
      expect((await waiting(b, { kind: 'CORRECTION' })).data.map((line) => line.id)).toEqual([id]);
    });

    it('the database hides and refuses the rows itself', async () => {
      const [a, b] = [await company(), await company()];
      const who = await worker(b);
      const row = await request((await ask(who, '23')).id);
      expect([await as(b, () => prisma.hrCorrectionRequest.count()), await as(a, () => prisma.hrCorrectionRequest.count())]).toEqual([1, 0]);
      await expect(as(a, () => prisma.hrCorrectionRequest.create({ data: { ...row, id: randomUUID(), key: randomUUID() } }))).rejects.toThrow(/row-level security/);
      expect(await as(a, () => prisma.hrCorrectionRequest.updateMany({ where: { id: row.id }, data: { reason: 'x' } }))).toEqual({ count: 0 });
      expect(await as(a, () => prisma.hrCorrectionRequest.deleteMany({ where: { id: row.id } }))).toEqual({ count: 0 });
    });

    it('the database takes no row that contradicts itself', async () => {
      const who = await worker(await company());
      const row = await request((await ask(who, '23')).id);
      const time = new Date();
      const add = (more: Partial<Prisma.HrCorrectionRequestUncheckedCreateInput>) => prisma.hrCorrectionRequest.create({ data: { ...row, id: randomUUID(), key: randomUUID(), date: new Date('2026-12-20'), ...more } });
      const wrong: Partial<Prisma.HrCorrectionRequestUncheckedCreateInput>[] = [
        { checkIn: null, checkOut: null }, { status: 'WAITING', decidedAt: time }, { status: 'APPROVED' }, { status: 'REJECTED', decidedAt: time }, { status: 'CANCELLED', decidedAt: time, comment: 'x' },
      ];
      for (const more of wrong) await expect(add(more)).rejects.toThrow(/violates check constraint/);
      await expect(add({ date: row.date })).rejects.toThrow(/Unique constraint/);
      await expect(add({ key: row.key })).rejects.toThrow(/Unique constraint/);
      await add({ status: 'REJECTED', decidedAt: time, comment: 'No', date: row.date });
    });

    it('goes with the person, and stays when the correction or the one who decided goes', async () => {
      const who = await worker(await company());
      const { id } = await ask(who, '23');
      await say(who.of, [id], 'APPROVED');
      await prisma.hrDayCorrection.deleteMany({ where: { employeeId: who.id } });
      expect(await request(id)).toMatchObject({ status: 'APPROVED', correctionId: null });
      await prisma.hrCorrectionRequest.update({ where: { id }, data: { decidedById: null } });
      expect((await own(who)).data[0].steps[1]).toMatchObject({ kind: 'APPROVED', by: null, as: null });
    });

    it('the migration keeps the rows inside their company, whoever asks', async () => {
      const [table] = await prisma.$queryRaw<{ enabled: boolean; forced: boolean }[]>`SELECT relrowsecurity AS enabled, relforcerowsecurity AS forced FROM pg_class WHERE relname = 'hr_correction_requests'`;
      expect(table).toEqual({ enabled: true, forced: true });
      expect(readFileSync(MIGRATION, 'utf8')).toMatch(/FORCE ROW LEVEL SECURITY/);
    });
  });

  it('60 people take as many queries as one, and 200 people with two months are read together', async () => {
    const of = await company();
    const crowd = async (count: number) => {
      const people = Array.from({ length: count }, () => ({ id: randomUUID(), companyId: of.companyId, employeeCode: `C${++seq}`, name: `Crowd ${seq}`, shopId: of.main }));
      await prisma.employee.createMany({ data: people });
      await prisma.hrHomeShop.createMany({ data: people.map(({ id }) => ({ companyId: of.companyId, employeeId: id, shopId: of.main })) });
      await prisma.hrUsualShift.createMany({ data: people.map(({ id }) => ({ companyId: of.companyId, employeeId: id, shiftId: of.day, weeklyOffs: [], validFrom: new Date('2026-11-01') })) });
      const taps = people.flatMap(({ id }) => Array.from({ length: 54 }, (_, n) => [['IN', '08:55'], ['OUT', '18:05']].map(([kind, time]) => {
        const moment = new Date(new Date(`2026-11-01T${time}:00+05:30`).getTime() + n * 24 * 3600_000);
        return { companyId: of.companyId, employeeId: id, key: randomUUID(), kind: kind as 'IN', secondsAgo: 0, timeSure: true, phoneTime: 'x', deviceId: 'x', time: moment, receivedAt: moment, refused: false, marks: n % 9 ? [] : ['OUTSIDE' as const], place: 'AT_SHOP' as const, photo: 'NONE' as const };
      })).flat());
      for (let start = 0; start < taps.length; start += 2000) await prisma.hrPunch.createMany({ data: taps.slice(start, start + 2000) });
      await prisma.hrDayCorrection.createMany({ data: people.map(({ id }) => ({ companyId: of.companyId, employeeId: id, date: new Date('2026-12-01'), kind: 'RESULT' as const, first: 'PRESENT' as const, second: 'PRESENT' as const, reason: 'x', basis: {}, correctedAt: new Date() })) });
    };
    const cost = async (work: () => Promise<unknown>) => { queries = 0; await work(); return queries; };
    const all = async () => ({ list: await cost(() => waiting(of)), counts: await cost(() => counts(of)), decided: await cost(() => decided(of)) });
    await crowd(1);
    // The first call also reads what stays in memory after it.
    await waiting(of);
    const one = await all();
    await crowd(199);
    const many = await all();
    expect(many).toEqual(one);
    // Two of them are for closed months: which ones are closed, and whether the company closes any.
    expect(one.list).toBeLessThan(35);
    expect((await counts(of)).total).toBeGreaterThan(200);
  });
});
