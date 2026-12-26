import { randomUUID } from 'crypto';
import type { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import type { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { MeService } from '../src/modules/attendance/me.service';
import { AuditService } from '../src/modules/audit/audit.service';
import type { CreateEmployeeDto } from '../src/modules/employees/dto/create-employee.dto';
import type { UpdateEmployeeDto } from '../src/modules/employees/dto/update-employee.dto';
import { EmployeesService } from '../src/modules/employees/employees.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { BankYes } from '../src/modules/hr-notice/bank-yes.service';
import type { ListNoticePeopleDto, NoticeDto, SaveNoticeDraftDto, SignedOnPaperDto } from '../src/modules/hr-notice/hr-notice.dto';
import { HrNoticeService } from '../src/modules/hr-notice/hr-notice.service';
import type { AnswerNoticeDto } from '../src/modules/hr-notice/my-notice.dto';
import { MyNoticeService } from '../src/modules/hr-notice/my-notice.service';
import { NoticePeopleService } from '../src/modules/hr-notice/notice-people.service';
import { StaffPhonesService } from '../src/modules/staff-logins/staff-phones.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/** 12:00 in India on Thursday, 24 December 2026, unless a test says otherwise. */
const NOON = '2026-12-24T06:30:00.000Z';
const INDIA = 'Asia/Kolkata';
const TEXT = {
  text: '# What we keep\nYour name and your check-ins.', textTamil: null, bankText: 'Your account is used to pay your salary.', bankTextTamil: null,
  contactName: 'Meena Raman', contactReach: '+91 90000 00161',
} satisfies SaveNoticeDraftDto;
const ACCOUNT = { bankAccountName: 'Asha', bankAccountNumber: '000123456789', bankIfsc: 'HDFC0000001' };

/** The privacy notice on a real database (no Redis, no HTTP); everybody sees only their own company's rows. */
(process.env.DATABASE_URL ? describe : describe.skip)('Privacy notice for staff (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let notices: HrNoticeService;
  let people: NoticePeopleService;
  let mine: MyNoticeService;
  let employees: EmployeesService;
  let history: HrHistoryService;
  let roles: Record<string, string>;
  const switchedOff = new Set<string>();
  /** Companies with the switch hr-office. */
  const withHrRole = new Set<string>();
  const settings: Record<string, string> = {};
  const saved = { keys: process.env.SECRET_VAULT_KEYS, active: process.env.SECRET_VAULT_ACTIVE_KEY };
  const companies: string[] = [];
  const users: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  type Company = { companyId: string; hr: RequestUser; main: string; second: string };
  type Worker = { of: Company; id: string; userId: string; device: string };

  async function account(name: string, role: RoleName, companyId: string): Promise<string> {
    const { id } = await prisma.user.create({ data: { name, email: `hn-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId: roles[role] } });
    users.push(id);
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId: roles[role] } });
    return id;
  }

  async function company(timeZone = INDIA): Promise<Company> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `HN${tag}${n}`, companyName: `Notice ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY } });
    companies.push(companyId);
    await prisma.tenantRegionalSettings.create({ data: { companyId, timeZone } });
    const shop = async (shopName: string) => (await prisma.shop.create({ data: { companyId, shopNumber: `HN-${tag}-${++seq}`, shopName, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `hn-${tag.toLowerCase()}-${seq}@e2e.local` } })).id;
    const [main, second] = [await shop('Main'), await shop('Second')];
    const id = await account(`Owner ${n}`, RoleName.OWNER, companyId);
    return { companyId, main, second, hr: { id, email: 'owner@e2e.local', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: [main, second], permissions: ['employee:read', 'employee:write', 'employee:private'] } };
  }

  /** Runs a call as over HTTP: inside the company, never above it. The clock goes on a little, for the order of the lines. */
  const as = <T>(of: Company, fn: (hr: RequestUser) => Promise<T>) => {
    jest.setSystemTime(Date.now() + 1);
    return TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () => await fn(of.hr));
  };
  const add = (of: Company, more: Partial<CreateEmployeeDto> = {}) => as(of, (hr) => employees.create(hr, { name: 'Asha', employeeCode: `E${++seq}`, shopId: of.main, ...more }));
  /** Somebody who is signed in to the HR app. */
  async function worker(of: Company, more: Partial<CreateEmployeeDto> = {}): Promise<Worker> {
    const userId = await account('Login', RoleName.STAFF, of.companyId);
    const { id } = await add(of, { userId, ...more });
    const device = `phone-${tag}-${++seq}`;
    await prisma.session.create({ data: { userId, refreshHash: 'x', client: 'hr-app', deviceId: device, activeCompanyId: of.companyId, createdAt: new Date('2020-01-01'), expiresAt: new Date('2030-01-01') } });
    return { of, id, userId, device };
  }
  const caller = ({ of, userId, device }: Worker) => [{ ...of.hr, id: userId, role: RoleName.STAFF, permissions: [] as string[], appDeviceId: device }, { 'x-client': 'hr-app', 'x-device-id': device }] as const;
  const read = (who: Worker) => as(who.of, () => mine.get(...caller(who)));
  const answer = (who: Worker, noticeId: string, more: Partial<AnswerNoticeDto>) => as(who.of, () => mine.answer(...caller(who), { key: randomUUID(), noticeId, language: 'EN', ...more }));
  const start = (who: Worker) => as(who.of, () => mine.onStart(who.of.companyId, who.id, INDIA));

  const save = (of: Company, more: Partial<SaveNoticeDraftDto> = {}) => as(of, (hr) => notices.saveDraft(hr, { ...TEXT, ...more }));
  const publish = (of: Company, from = '2026-12-24', version?: number) => as(of, (hr) => notices.publish(hr, { from, version }));
  const overview = (of: Company) => as(of, (hr) => notices.overview(hr));
  /** A version in force from today on. */
  const inForce = async (of: Company, more: Partial<SaveNoticeDraftDto> = {}): Promise<NoticeDto> => {
    await save(of, more);
    return publish(of);
  };
  const paper = (of: Company, employeeId: string, noticeId: string, more: Partial<SignedOnPaperDto> = {}) =>
    as(of, (hr) => people.signed(hr, { employeeId, noticeId, notice: true, bank: null, signedOn: '2026-12-24', ...more }));
  const list = async (of: Company, query: ListNoticePeopleDto = {}) => as(of, (hr) => people.list(hr, query));
  const names = async (of: Company, query: ListNoticePeopleDto) => (await list(of, query)).data.map(({ name }) => name);
  const edit = (of: Company, id: string, dto: UpdateEmployeeDto) => as(of, (hr) => employees.update(hr, id, dto));
  const lines = async (of: Company, employeeId?: string) => (await as(of, (hr) => history.list(hr, { kind: employeeId ? 'employee' : 'setup', employeeId, take: 100 }))).data
    .filter(({ action }) => /NOTICE|BANK_YES/.test(action)).reverse().map(({ action, changes }) => [action, ...(changes as { field: string; from: string | null; to: string | null }[]).map(({ field, from, to }) => `${field} ${from ?? '-'} ${to ?? '-'}`)].join(', '));

  /** Status with the code and the named field of a refusal, or 'done'. */
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
    return [error.getStatus(), code, details?.field].filter(Boolean).join(' ');
  });
  /** Only the clock: the database driver needs its timers. */
  const at = (instant: string) => jest.useFakeTimers({ now: new Date(instant), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await prisma.role.createMany({ data: [{ name: RoleName.STAFF, permissions: [] }], skipDuplicates: true });
    roles = Object.fromEntries((await prisma.role.findMany()).map((role) => [role.name, role.id]));
    const audit = new AuditService(prisma);
    const flags = { isEnabled: async (companyId: string) => !switchedOff.has(companyId) } as unknown as FeatureFlagsService;
    const office = new HrOffice({ isEnabled: async (companyId: string) => withHrRole.has(companyId) } as unknown as FeatureFlagsService);
    notices = new HrNoticeService(prisma, audit, office);
    people = new NoticePeopleService(prisma, audit, office);
    const bankYes = new BankYes(prisma, flags, { get: (key: string) => settings[key] } as unknown as ConfigService);
    mine = new MyNoticeService(prisma, flags, new MeService(prisma, new StaffPhonesService(prisma, audit)), bankYes);
    employees = new EmployeesService(prisma, {} as never, audit, office, bankYes);
    history = new HrHistoryService(prisma, office);
  });
  beforeEach(() => {
    at(NOON);
    for (const key of Object.keys(settings)) delete settings[key];
    process.env.SECRET_VAULT_KEYS = `hn:${Buffer.alloc(32, 7).toString('base64')}`;
    delete process.env.SECRET_VAULT_ACTIVE_KEY;
  });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    for (const [name, value] of [['SECRET_VAULT_KEYS', saved.keys], ['SECRET_VAULT_ACTIVE_KEY', saved.active]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    if (!prisma) return;
    await prisma.session.deleteMany({ where: { userId: { in: users } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  describe('company separation', () => {
    it('nothing of another company is seen or changed, and it is answered like an unknown id', async () => {
      const [a, b] = [await company(), await company()];
      const [own, theirs] = [await inForce(a), await inForce(b)];
      const [asha, bala] = [await worker(a), await worker(b, { name: 'Bala' })];
      await save(b);
      const coming = await publish(b, '2027-01-01');
      await answer(bala, theirs.id, { answer: 'READ', bank: 'YES' });

      expect((await overview(a)).current?.id).toBe(own.id);
      expect((await list(a)).data.map(({ employeeId }) => employeeId)).toEqual([asha.id]);
      expect(await lines(a)).toEqual(['NOTICE_PUBLISHED, version - 1, from - 2026-12-24']);
      for (const id of [theirs.id, coming.id, randomUUID()]) {
        expect(await refusal(as(a, (hr) => notices.takeBack(hr, id)))).toBe('404 NOTICE_NOT_FOUND');
        expect(await refusal(paper(a, asha.id, id))).toBe('404 NOTICE_NOT_FOUND');
        expect(await refusal(answer(asha, id, { answer: 'READ' }))).toBe('409 NOTICE_CHANGED');
      }
      for (const id of [bala.id, randomUUID()]) {
        expect(await refusal(paper(a, id, own.id))).toBe('404 EMPLOYEE_NOT_FOUND');
        expect(await refusal(as(a, (hr) => people.person(hr, id)))).toBe('404 EMPLOYEE_NOT_FOUND');
      }
      expect((await list(a, { cursor: bala.id })).data).toEqual([]);
      expect((await list(a, { shopId: b.main })).data).toEqual([]);
    });

    it('the database hides and refuses the rows itself', async () => {
      const [a, b] = [await company(), await company()];
      const notice = await inForce(b);
      const who = await worker(b);
      await answer(who, notice.id, { answer: 'READ' });
      const counts = (of: Company) => as(of, () => Promise.all([prisma.hrNotice.count(), prisma.hrNoticeAnswer.count()]));
      expect(await counts(b)).toEqual([1, 1]);
      expect(await counts(a)).toEqual([0, 0]);
      await expect(as(a, () => prisma.hrNotice.create({ data: { ...TEXT, companyId: b.companyId, edit: 9, editedAt: new Date() } }))).rejects.toThrow(/row-level security/);
      await expect(as(a, () => prisma.hrNoticeAnswer.create({ data: { companyId: b.companyId, employeeId: who.id, noticeId: notice.id, reply: 'READ', way: 'PAPER', day: new Date('2026-12-24'), answeredAt: new Date() } }))).rejects.toThrow(/row-level security/);
    });
  });

  describe('the text', () => {
    it('starts empty, is saved unfinished, and refuses a save over a newer draft', async () => {
      const own = await company();
      expect(await overview(own)).toEqual({ draft: null, current: null, coming: null, earlier: [] });
      const first = await save(own, { text: '', version: null });
      expect(first).toEqual({ ...TEXT, text: '', version: 1 });
      expect(await save(own, { text: '', version: 1 })).toEqual(first);
      expect(await save(own, { text: 'Mine', version: 1 })).toMatchObject({ text: 'Mine', version: 2 });
      for (const version of [1, null]) {
        const error = await save(own, { text: 'Late', version }).catch((e: HttpException) => e.getResponse());
        expect(error).toMatchObject({ code: 'CHANGED_MEANWHILE', details: { by: expect.stringMatching(/^Owner/), at: expect.stringMatching(/^2026-12-24T/) } });
      }
      expect((await overview(own)).draft?.text).toBe('Mine');
      expect(await lines(own)).toEqual([]);
    });

    it('two first drafts at once leave one', async () => {
      const own = await company();
      const results = await Promise.all(['A', 'B', 'C'].map((text) => refusal(save(own, { text, version: null }))));
      expect(results.sort()).toEqual(['409 CHANGED_MEANWHILE', '409 CHANGED_MEANWHILE', 'done']);
      expect(await prisma.hrNotice.count({ where: { companyId: own.companyId } })).toBe(1);
    });

    it('is published only when it is finished', async () => {
      const own = await company();
      expect(await refusal(publish(own))).toBe('404 NO_DRAFT');
      const missing: [Partial<SaveNoticeDraftDto>, string][] = [
        [{ text: '' }, 'text'], [{ bankText: '' }, 'bankText'], [{ contactName: '' }, 'contactName'], [{ contactReach: '' }, 'contactReach'],
        [{ textTamil: 'x' }, 'bankTextTamil'], [{ bankTextTamil: 'x' }, 'textTamil'], [{ text: 'Kept for [[years]]' }, 'text'],
        [{ contactName: '[[name for complaints]]' }, 'contactName'], [{ contactReach: '[[phone]]' }, 'contactReach'],
      ];
      for (const [more, field] of missing) {
        await save(own, more);
        expect([field, await refusal(publish(own))]).toEqual([field, `400 NOTICE_NOT_FINISHED ${field}`]);
      }
      const { version } = await save(own);
      for (const from of ['2026-12-23', '2027-12-25']) expect(await refusal(publish(own, from))).toBe('400 BAD_FIRST_DAY from');
      expect(await refusal(publish(own, '2026-12-24', version - 1))).toBe('409 CHANGED_MEANWHILE');
      expect(await publish(own, '2027-12-24', version)).toMatchObject({ version: 1, bankVersion: 1, from: '2027-12-24', publishedBy: expect.stringMatching(/^Owner/) });
      expect((await overview(own)).draft).toBeNull();
    });

    it('the first day is a day of the company, not of the server', async () => {
      const own = await company('Pacific/Kiritimati');
      await save(own);
      // Still the 24th in UTC, already the 25th there.
      at('2026-12-24T11:00:00.000Z');
      expect(await refusal(publish(own, '2026-12-24'))).toBe('400 BAD_FIRST_DAY from');
      expect(await publish(own, '2026-12-25')).toMatchObject({ from: '2026-12-25' });
      expect((await overview(own)).current?.version).toBe(1);
    });

    it('a new version starts on its day; the bank text has a number of its own', async () => {
      const own = await company();
      await inForce(own);
      await save(own, { text: 'Second' });
      expect(await publish(own, '2027-01-01')).toMatchObject({ version: 2, bankVersion: 1 });
      await save(own, { text: 'Third', bankText: 'Another use' });
      expect(await refusal(publish(own, '2027-01-02'))).toBe('409 NOTICE_COMING');
      expect(await overview(own)).toMatchObject({ draft: { text: 'Third' }, current: { version: 1 }, coming: { version: 2 }, earlier: [] });
      // 1 January in India, still 31 December in UTC.
      at('2026-12-31T18:31:00.000Z');
      expect(await overview(own)).toMatchObject({ current: { version: 2 }, coming: null, earlier: [{ version: 1 }] });
      expect(await publish(own, '2027-01-01')).toMatchObject({ version: 3, bankVersion: 2 });
      expect((await overview(own)).current?.version).toBe(3);
    });

    it('a coming version is taken back into the draft, and only a coming one', async () => {
      const own = await company();
      const now = await inForce(own);
      await save(own, { text: 'Second' });
      const coming = await publish(own, '2027-01-01');
      expect(await refusal(as(own, (hr) => notices.takeBack(hr, now.id)))).toBe('409 NOTICE_STARTED');
      const { version } = await save(own, { text: 'Third' });
      expect(await refusal(as(own, (hr) => notices.takeBack(hr, coming.id)))).toBe('409 DRAFT_EXISTS');
      // An emptied draft is no work to lose.
      const empty = await save(own, { text: '', bankText: '', version });
      const back = await as(own, (hr) => notices.takeBack(hr, coming.id));
      expect(back).toMatchObject({ text: 'Second' });
      expect(back.version).toBeGreaterThan(empty.version);
      expect(await overview(own)).toMatchObject({ draft: { text: 'Second' }, current: { id: now.id }, coming: null, earlier: [] });
      expect(await publish(own, '2027-02-01')).toMatchObject({ version: 2, bankVersion: 1 });
      expect(await lines(own)).toEqual(['NOTICE_PUBLISHED, version - 1, from - 2026-12-24', 'NOTICE_PUBLISHED, version - 2, from - 2027-01-01', 'NOTICE_TAKEN_BACK, version 2 -, from 2027-01-01 -', 'NOTICE_PUBLISHED, version - 2, from - 2027-02-01']);
    });

    it('a coming version that somebody signed stays', async () => {
      const own = await company();
      const { id } = await add(own);
      await save(own);
      const coming = await publish(own, '2027-01-01');
      await paper(own, id, coming.id);
      expect(await refusal(as(own, (hr) => notices.takeBack(hr, coming.id)))).toBe('409 NOTICE_ANSWERED');
    });
  });

  describe('in the HR app', () => {
    it('shows the version in force and keeps the answers', async () => {
      const own = await company();
      const who = await worker(own);
      expect(await read(who)).toBeNull();
      expect(await start(who)).toBeNull();
      const notice = await inForce(own, { textTamil: 'தமிழ்', bankTextTamil: 'வங்கி' });
      expect(await read(who)).toEqual({
        id: notice.id, version: 1, from: '2026-12-24', changed: false, company: expect.stringMatching(/^Notice /), contact: { name: 'Meena Raman', reach: '+91 90000 00161' },
        texts: [{ language: 'EN', text: TEXT.text, bankText: TEXT.bankText }, { language: 'TA', text: 'தமிழ்', bankText: 'வங்கி' }], answer: null, bank: null,
      });
      expect(await start(who)).toEqual({ id: notice.id, version: 1, mustAnswer: true, agreed: null });
      expect(await answer(who, notice.id, { answer: 'NOT_AGREED', language: 'TA' })).toMatchObject({ answer: { value: 'NOT_AGREED', at: '2026-12-24' }, bank: null });
      expect(await start(who)).toEqual({ id: notice.id, version: 1, mustAnswer: false, agreed: false });
      expect(await answer(who, notice.id, { answer: 'READ', bank: 'YES' })).toMatchObject({ answer: { value: 'READ' }, bank: { value: 'YES' } });
      expect(await start(who)).toMatchObject({ mustAnswer: false, agreed: true });
      expect(await prisma.hrNoticeAnswer.findMany({ where: { employeeId: who.id }, orderBy: { answeredAt: 'asc' }, select: { reply: true, language: true, way: true, userId: true } })).toEqual([
        { reply: 'NOT_AGREED', language: 'TA', way: 'APP', userId: who.userId }, ...['READ', 'BANK_YES'].map((reply) => ({ reply, language: 'EN', way: 'APP', userId: who.userId })),
      ]);
    });

    it('asks again for a new version; the bank answer stays while its text is the same', async () => {
      const own = await company();
      const who = await worker(own);
      const first = await inForce(own);
      await answer(who, first.id, { answer: 'READ', bank: 'YES' });
      const second = await inForce(own, { text: 'Second' });
      expect(await read(who)).toMatchObject({ version: 2, changed: true, answer: null, bank: { value: 'YES' } });
      expect(await start(who)).toMatchObject({ id: second.id, mustAnswer: true, agreed: null });
      expect(await refusal(answer(who, first.id, { answer: 'READ' }))).toBe('409 NOTICE_CHANGED');
      await inForce(own, { bankText: 'Another use' });
      expect(await read(who)).toMatchObject({ version: 3, bank: null });
    });

    it('keeps an answer once that is sent twice, also at the same time', async () => {
      const own = await company();
      const [who, colleague] = [await worker(own), await worker(own)];
      const notice = await inForce(own);
      const key = randomUUID();
      const sent = { key, answer: 'READ', bank: 'YES' } as const;
      await Promise.all([1, 2, 3].map(() => answer(who, notice.id, sent)));
      await answer(colleague, notice.id, sent);
      expect(await prisma.hrNoticeAnswer.count({ where: { employeeId: who.id } })).toBe(2);
      expect(await refusal(answer(who, notice.id, { key, answer: 'READ' }))).toBe('409 KEY_USED');
      expect(await refusal(answer(who, notice.id, { key, answer: 'READ', bank: 'NO' }))).toBe('409 KEY_USED');
      expect(await refusal(answer(who, notice.id, {}))).toBe('400 NO_ANSWER');
      // The lost answer still counts after a new version came.
      await inForce(own, { text: 'Second' });
      expect(await answer(who, notice.id, sent)).toMatchObject({ version: 2, answer: null });
    });

    it('a yes is taken back, which HR sees', async () => {
      const own = await company();
      const who = await worker(own);
      const notice = await inForce(own);
      await answer(who, notice.id, { answer: 'READ', bank: 'NO' });
      await answer(who, notice.id, { bank: 'YES' });
      expect(await answer(who, notice.id, { bank: 'NO' })).toMatchObject({ bank: { value: 'NO' } });
      await answer(who, notice.id, { bank: 'NO' });
      expect(await lines(own, who.id)).toEqual(['BANK_YES_ENDED, version - 1']);
      expect(await names(own, { state: 'BANK_NO' })).toEqual(['Asha']);
      // After a reset the login is not of this company any more, but the person who said it still is.
      await prisma.companyMembership.updateMany({ where: { userId: who.userId, companyId: own.companyId }, data: { status: 'REMOVED' } });
      const by = async () => (await as(own, (hr) => history.list(hr, { kind: 'employee', employeeId: who.id, take: 100 }))).data.find(({ action }) => action === 'BANK_YES_ENDED')?.by;
      expect(await by()).toBe('Asha');
    });

    it('under 18 the app does not ask about the bank account, and nobody has to answer before a check-in', async () => {
      const own = await company();
      const who = await worker(own, { dateOfBirth: '2009-06-01' });
      const notice = await inForce(own);
      expect(await read(who)).toMatchObject({ texts: [{ language: 'EN', text: TEXT.text, bankText: null }] });
      expect(await refusal(answer(who, notice.id, { answer: 'READ', bank: 'YES' }))).toBe('409 BANK_ON_PAPER');
      expect(await start(who)).toMatchObject({ mustAnswer: false, agreed: null });
      expect(await answer(who, notice.id, { answer: 'READ' })).toMatchObject({ answer: { value: 'READ' } });
    });

    it('does not ask about the bank account from the last day in the settings on; an earlier yes stays and can be taken back', async () => {
      const own = await company();
      const who = await worker(own);
      const notice = await inForce(own, { textTamil: 'தமிழ்', bankTextTamil: 'வங்கி' });
      settings.HR_BANK_YES_UNTIL = '2026-12-25';
      expect(await answer(who, notice.id, { answer: 'READ', bank: 'YES' })).toMatchObject({ texts: [{ bankText: TEXT.bankText }, { bankText: 'வங்கி' }], bank: { value: 'YES' } });
      settings.HR_BANK_YES_UNTIL = '2026-12-24';
      expect(await read(who)).toMatchObject({ texts: [{ language: 'EN', text: TEXT.text, bankText: null }, { language: 'TA', text: 'தமிழ்', bankText: null }], bank: { value: 'YES' } });
      expect(await answer(who, notice.id, { bank: 'NO' })).toMatchObject({ texts: [{ bankText: null }, { bankText: null }], bank: { value: 'NO' } });
      delete settings.HR_BANK_YES_UNTIL;
    });

    it('has a limit for one day', async () => {
      const own = await company();
      const who = await worker(own);
      const notice = await inForce(own);
      await prisma.hrNoticeAnswer.createMany({ data: Array.from({ length: 40 }, () => ({ companyId: own.companyId, employeeId: who.id, noticeId: notice.id, reply: 'READ' as const, way: 'APP' as const, language: 'EN' as const, key: randomUUID(), day: new Date('2026-12-24'), answeredAt: new Date() })) });
      expect(await refusal(answer(who, notice.id, { answer: 'READ' }))).toBe('429 TOO_MANY');
      at('2026-12-25T06:30:00.000Z');
      expect(await refusal(answer(who, notice.id, { answer: 'READ' }))).toBe('done');
    });

    it('is closed while it is switched off, and the start says nothing', async () => {
      const own = await company();
      const who = await worker(own);
      const notice = await inForce(own);
      switchedOff.add(own.companyId);
      expect(await start(who)).toBeNull();
      expect(await refusal(read(who))).toBe('403 NOT_SWITCHED_ON');
      expect(await refusal(answer(who, notice.id, { answer: 'READ' }))).toBe('403 NOT_SWITCHED_ON');
    });
  });

  describe('who has read it', () => {
    it('one line for each working person, by name, with every answer as a filter', async () => {
      const own = await company();
      const notice = await inForce(own);
      const [asha, bala, chitra] = [await worker(own), await worker(own, { name: 'Bala', shopId: own.second }), await worker(own, { name: 'Chitra' })];
      await add(own, { name: 'Dev 100%' });
      await add(own, { name: 'Gone', status: 'EXITED' });
      await answer(asha, notice.id, { answer: 'READ', bank: 'YES' });
      await answer(bala, notice.id, { answer: 'NOT_AGREED', bank: 'NO' });
      expect((await list(own)).data).toEqual([
        { employeeId: asha.id, name: 'Asha', shop: 'Main', answer: 'READ', version: 1, at: '2026-12-24', how: 'APP', bank: 'YES', hasAccount: false },
        { employeeId: bala.id, name: 'Bala', shop: 'Second', answer: 'NOT_AGREED', version: 1, at: '2026-12-24', how: 'APP', bank: 'NO', hasAccount: false },
        { employeeId: chitra.id, name: 'Chitra', shop: 'Main', answer: null, version: null, at: null, how: null, bank: null, hasAccount: false },
        { employeeId: expect.any(String), name: 'Dev 100%', shop: 'Main', answer: null, version: null, at: null, how: null, bank: null, hasAccount: false },
      ]);
      expect(await names(own, { state: 'READ' })).toEqual(['Asha']);
      expect(await names(own, { state: 'NOT_AGREED' })).toEqual(['Bala']);
      expect(await names(own, { state: 'NOT_YET' })).toEqual(['Chitra', 'Dev 100%']);
      expect(await names(own, { state: 'NO_BANK_YES' })).toEqual(['Chitra', 'Dev 100%']);
      expect(await names(own, { state: 'BANK_NO' })).toEqual(['Bala']);
      expect(await names(own, { shopId: own.second })).toEqual(['Bala']);
      expect(await names(own, { search: 'HIT' })).toEqual(['Chitra']);
      expect(await names(own, { search: '%' })).toEqual(['Dev 100%']);

      const second = await inForce(own, { text: 'Second' });
      expect((await list(own)).data[0]).toMatchObject({ answer: null, version: 1, at: '2026-12-24', bank: 'YES' });
      expect(await names(own, { state: 'READ' })).toEqual([]);
      await answer(asha, second.id, { answer: 'READ' });
      expect(await as(own, (hr) => people.person(hr, asha.id))).toMatchObject({ answer: 'READ', version: 2 });
    });

    it('comes in pages, also with people of the same name', async () => {
      const own = await company();
      for (const name of ['B', 'A', 'B', 'C', 'B']) await add(own, { name });
      const seen: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await list(own, { take: 2, cursor });
        expect(page.data.length).toBeLessThanOrEqual(2);
        seen.push(...page.data.map(({ employeeId, name }) => `${name}${employeeId}`));
        cursor = page.meta.nextCursor ?? undefined;
      } while (cursor);
      expect(seen.map((line) => line[0])).toEqual(['A', 'B', 'B', 'B', 'C']);
      expect(new Set(seen).size).toBe(5);
    });

    it('works without a notice', async () => {
      const own = await company();
      await add(own);
      expect((await list(own)).data).toMatchObject([{ name: 'Asha', answer: null, bank: null }]);
      expect(await names(own, { state: 'NOT_YET' })).toEqual(['Asha']);
    });
  });

  describe('signed on paper', () => {
    it('counts from the day of the signature, and the same paper is kept once', async () => {
      const own = await company();
      const { id } = await add(own);
      const notice = await inForce(own);
      at('2026-12-28T06:30:00.000Z');
      expect(await refusal(paper(own, id, notice.id, { notice: false }))).toBe('400 NOTHING_SIGNED notice');
      expect(await refusal(paper(own, id, notice.id, { signedOn: '2026-12-23' }))).toBe('400 SIGNED_TOO_EARLY signedOn');
      expect(await refusal(paper(own, id, notice.id, { signedOn: '2026-12-29' }))).toBe('400 SIGNED_TOO_LATE signedOn');
      const signed = await paper(own, id, notice.id, { bank: 'YES', signedOn: '2026-12-26' });
      expect(signed).toEqual({ employeeId: id, name: 'Asha', shop: 'Main', answer: 'READ', version: 1, at: '2026-12-26', how: 'PAPER', bank: 'YES', hasAccount: false });
      expect(await paper(own, id, notice.id, { bank: 'YES', signedOn: '2026-12-26' })).toEqual(signed);
      expect(await prisma.hrNoticeAnswer.count({ where: { employeeId: id } })).toBe(2);
      expect((await lines(own, id)).sort()).toEqual(['BANK_YES_ON_PAPER, version - 1, signedOn - 2026-12-26', 'NOTICE_ON_PAPER, version - 1, signedOn - 2026-12-26']);
      // An older paper changes nothing about today.
      expect(await paper(own, id, notice.id, { notice: false, bank: 'NO', signedOn: '2026-12-25' })).toMatchObject({ bank: 'YES' });
      expect(await paper(own, id, notice.id, { notice: false, bank: 'NO', signedOn: '2026-12-28' })).toMatchObject({ bank: 'NO' });
      expect((await lines(own, id)).slice(2)).toEqual(['BANK_YES_ENDED, version - 1, signedOn - 2026-12-28']);
    });

    it('with an HR role only the Owner and HR do it, and nobody in HR for themselves', async () => {
      const own = await company();
      const notice = await inForce(own);
      const { id } = await add(own);
      const hr = { ...own, hr: { ...own.hr, id: await account('Meena', RoleName.VIEWER, own.companyId), role: RoleName.VIEWER, isHr: true } };
      const { id: ownId } = await add(own, { userId: hr.hr.id });
      const admin = { ...own, hr: { ...own.hr, role: RoleName.ADMIN } };
      withHrRole.add(own.companyId);
      expect(await refusal(paper(hr, id, notice.id))).toBe('done');
      expect(await refusal(paper(hr, ownId, notice.id))).toBe('403 OWN_RECORD');
      expect(await refusal(paper(own, ownId, notice.id))).toBe('done');
      expect(await refusal(save(hr))).toBe('done');
      for (const step of [save(admin), publish(admin), as(admin, (user) => notices.takeBack(user, notice.id)), paper(admin, id, notice.id)]) expect(await refusal(step)).toBe('403 PEOPLE_READ_ONLY');
    });
  });

  describe('a bank account', () => {
    it('is written down only after the yes to the present text; emptying it is free', async () => {
      const own = await company();
      expect(await refusal(add(own, ACCOUNT))).toBe('409 BANK_YES_MISSING');
      const { id } = await add(own);
      expect(await refusal(edit(own, id, ACCOUNT))).toBe('409 BANK_YES_MISSING');
      const notice = await inForce(own);
      expect(await refusal(edit(own, id, ACCOUNT))).toBe('409 BANK_YES_MISSING');
      expect(await refusal(edit(own, id, { upiId: 'asha@upi' }))).toBe('409 BANK_YES_MISSING');
      await paper(own, id, notice.id, { bank: 'YES' });
      expect(await refusal(edit(own, id, ACCOUNT))).toBe('done');

      const saved = async (of = own) => (await list(of)).data[0].hasAccount;
      expect(await saved()).toBe(true);
      // Whether there is one is not told about somebody whose pay the Owner has hidden.
      await prisma.employee.update({ where: { id }, data: { payHiddenAt: new Date() } });
      expect([await saved(), await saved({ ...own, hr: { ...own.hr, role: RoleName.ADMIN } })]).toEqual([true, false]);
      await prisma.employee.update({ where: { id }, data: { payHiddenAt: null } });

      await paper(own, id, notice.id, { notice: false, bank: 'NO' });
      // The form sends every field; what stays the same is no change.
      expect(await refusal(edit(own, id, { designation: 'Cashier', bankAccountName: ACCOUNT.bankAccountName, bankIfsc: ACCOUNT.bankIfsc }))).toBe('done');
      expect(await refusal(edit(own, id, { bankIfsc: 'HDFC0000002' }))).toBe('409 BANK_YES_MISSING');
      expect(await refusal(edit(own, id, { bankAccountName: '', bankAccountNumber: '', bankIfsc: '' }))).toBe('done');
      expect(await as(own, (hr) => employees.get(hr, id))).toMatchObject({ bankAccountName: '', bankAccountNumber: null, bankIfsc: '' });
      expect(await saved()).toBe(false);
    });

    it('a yes to an older bank text is no yes', async () => {
      const own = await company();
      const { id } = await add(own);
      const first = await inForce(own);
      await inForce(own, { bankText: 'Another use' });
      await paper(own, id, first.id, { bank: 'YES' });
      expect(await refusal(edit(own, id, ACCOUNT))).toBe('409 BANK_YES_MISSING');
    });

    it('is not asked for while the notice is off, nor from the last day in the settings on', async () => {
      const own = await company();
      settings.HR_BANK_YES_UNTIL = '2026-12-25';
      expect(await refusal(add(own, ACCOUNT))).toBe('409 BANK_YES_MISSING');
      settings.HR_BANK_YES_UNTIL = '2026-12-24';
      expect(await refusal(add(own, ACCOUNT))).toBe('done');
      delete settings.HR_BANK_YES_UNTIL;
      switchedOff.add(own.companyId);
      expect(await refusal(add(own, ACCOUNT))).toBe('done');
    });
  });
});
