import { randomUUID } from 'node:crypto';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, type Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as XLSX from 'xlsx';
import { payrollPortStub } from '../src/common/ledger-port/payroll-port.testing';
import { PayrollBooks } from '../src/modules/payroll/books/payroll-books.service';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { OpeningTotalsService } from '../src/modules/payroll/opening/opening-totals.service';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { PayrollService } from '../src/modules/payroll/payroll.service';
import { PaySetupService } from '../src/modules/payroll/setup/pay-setup.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { decideCovers, enterTotals, payReady } from './helpers/pay-ready';

type Cells = (string | number)[][];
const RIGHTS = ['employee:read', 'employee:write', 'payroll:read', 'payroll:manage'];
const HEADER = [
  'Employee number', 'Name', 'Salary from April to December 2026', 'Of it without bonus and gratuity', 'Income tax taken from it',
  'Professional tax April to September 2026', 'Professional tax October 2026 to March 2027', 'Salary from April 2025 to March 2026 without bonus and gratuity',
];
const [NUMBER, , , , , , SECOND] = HEADER;

/** What people were paid before the first month of the new payroll, on a real database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('Opening totals (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let totals: OpeningTotalsService;
  let setup: PaySetupService;
  let history: HrHistoryService;
  const on = new Set<string>();
  const flags = { isEnabled: async (companyId: string, feature: string) => on.has(`${companyId} ${feature}`), setEnabled: async (companyId: string, feature: string) => { on.add(`${companyId} ${feature}`); } };
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(180_000);
  const at = (day: string) => jest.useFakeTimers({ now: new Date(`${day}T06:30:00.000Z`), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    const [audit, office] = [new AuditService(prisma), new HrOffice(flags as unknown as FeatureFlagsService)];
    totals = new OpeningTotalsService(prisma, audit, office);
    setup = new PaySetupService(prisma, audit, new PayrollService(prisma, audit, office, new PayrollBooks(payrollPortStub())), new PayrollBooks(payrollPortStub()));
    history = new HrHistoryService(prisma, office);
  });
  beforeEach(() => { at('2026-12-28'); });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    if (!prisma) return;
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  /** Everything is entered for a start but the totals. Asha and Bala have worked here for long. */
  async function company() {
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `OT${tag}${++seq}`, companyName: `Totals ${tag} ${seq}` } });
    companies.push(companyId);
    const login = async (name: string, role: RoleName, marks: Partial<RequestUser> = {}): Promise<RequestUser> => {
      const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
      const { id, email } = await prisma.user.create({ data: { name, email: `ot-${tag.toLowerCase()}-${++seq}@e2e.local`, passwordHash: 'x', roleId } });
      await prisma.companyMembership.create({ data: { userId: id, companyId, roleId } });
      return { id, email, role, shopId: null, companyId, tenantShopIds: [], permissions: RIGHTS, ...marks };
    };
    const [owner, hr] = [await login('Suganya', RoleName.OWNER), await login('Meena', RoleName.SALES, { isHr: true })];
    const shop = await prisma.shop.create({ data: { companyId, shopNumber: `OT-${tag}-${++seq}`, shopName: 'Main', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `ot-${tag.toLowerCase()}-s${seq}@e2e.local` } });
    const hire = async (name: string, employeeCode: string, more: Partial<Prisma.EmployeeUncheckedCreateInput> = {}) =>
      (await prisma.employee.create({ data: { companyId, shopId: shop.id, name, employeeCode, joiningDate: parseDay('2024-03-04'), ...more } })).id;
    const [asha, bala] = [await hire('Asha', 'E-1'), await hire('Bala', 'E-2')];
    await payReady(prisma, flags as never, { companyId, shopId: shop.id, userId: owner.id });
    /** As over HTTP: inside the company, never above it. The clock goes on a little, for the order of the history. */
    const as = <T>(call: () => Promise<T>) => { jest.setSystemTime(Date.now() + 1); return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await call()); };
    const list = (user = hr, query: object = { firstMonth: '2027-01' }) => as(() => totals.list(user, query));
    const check = (rows: Cells, user = hr, firstMonth = '2027-01', header = HEADER) => as(() => totals.check(user, file(header, ...rows), firstMonth));
    /** Checked and saved, as the page does it. */
    const save = async (rows: Cells, { user = hr, firstMonth = '2027-01', header = HEADER, key = randomUUID(), checked }: { user?: RequestUser; firstMonth?: string; header?: string[]; key?: string; checked?: string } = {}) => {
      const sent = checked ?? (await check(rows, user, firstMonth, header)).checked;
      return as(() => totals.save(user, file(header, ...rows), { firstMonth, checked: sent, key }));
    };
    const set = (employeeId: string, more: object = {}, user = hr) =>
      as(() => totals.set(user, employeeId, { firstMonth: '2027-01', pay: '162000', payWithoutBonus: '150000', incomeTax: '0', lastYearPay: '114000', ptFirstHalf: '690', ptSecondHalf: '0', version: 0, ...more }));
    const versionOf = async () => (await prisma.hrPayroll.findUniqueOrThrow({ where: { companyId } })).version;
    const start = async (firstMonth = '2027-01') => { const version = await versionOf(); return as(() => setup.start(owner, { firstMonth, endOldDeductions: true, deleteDrafts: true, version })); };
    const missing = async (month?: string, user = owner) => (await as(() => setup.get(user, month))).missing.map(({ text }) => text);
    const story = async () => (await as(() => history.list(owner, { kind: 'pay', take: 100 }))).data.reverse()
      .map(({ action, employee, changes, reason }) => `${action} ${employee?.name}: ${changes.map(({ field, from, to }) => `${field} ${from ?? '-'} > ${to ?? '-'}`).join(', ')}${reason ? ` (${reason})` : ''}`);
    return { companyId, owner, hr, login, hire, asha, bala, as, list, check, save, set, start, missing, story, versionOf };
  }
  const file = (...rows: Cells) => {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Totals');
    return { originalname: 'totals.xlsx', buffer: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer };
  };
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
    return [error.getStatus(), code ?? details?.field].filter(Boolean).join(' ');
  });
  const ASHA = ['E-1', 'Asha', '1,62,000', '1,50,000', 0, 690, 'Not taken yet', '1,14,000'];
  const BALA = ['E-2', 'Bala', 90_000, 90_000, 500, 690, 690, 100_000];

  it('a file brings the totals of many people, once, and says in the history what changed for each', async () => {
    const { save, list, story, companyId } = await company();
    expect(await list()).toMatchObject({ firstMonth: '2027-01', until: '2026-12-31', missing: 2, tellsAll: true, people: [{ employee: { name: 'Asha' }, version: 0, totals: null, mayChange: true }, { totals: null }] });
    // By the same names as in the file.
    expect((await list()).columns).toEqual((['pay', 'payWithoutBonus', 'incomeTax', 'ptFirstHalf', 'ptSecondHalf', 'lastYearPay'] as const).map((field, at) => ({ field, name: HEADER[at + 2], about: expect.any(String) })));
    const key = randomUUID();
    expect(await save([ASHA, BALA], { key })).toEqual({ people: 2, changed: 2 });
    expect(await list()).toMatchObject({
      missing: 0, people: [
        { version: 1, totals: { pay: '162000.00', payWithoutBonus: '150000.00', incomeTax: '0.00', ptFirstHalf: '690.00', ptSecondHalf: '0.00', lastYearPay: '114000.00' } }, { version: 1, totals: { pay: '90000.00' } },
      ],
    });
    // Sent twice, and saved once more.
    expect(await save([ASHA, BALA], { key, checked: 'x'.repeat(64) })).toEqual({ people: 2, changed: 2 });
    expect(await refusal(save([ASHA], { key, checked: 'x'.repeat(64) }))).toBe('409 KEY_USED');
    expect(await save([ASHA, BALA])).toEqual({ people: 2, changed: 0 });
    expect(await save([['E-2', 1250]], { header: [NUMBER, SECOND] })).toEqual({ people: 1, changed: 1 });
    // Those of one file have the same time.
    expect((await story()).sort()).toEqual([
      'PAY_OPENING_SET Asha: firstMonth - > 2027-01, pay - > 162000.00, payWithoutBonus - > 150000.00, incomeTax - > 0.00, ptFirstHalf - > 690.00, ptSecondHalf - > 0.00, lastYearPay - > 114000.00 (From an Excel file)',
      expect.stringMatching(/^PAY_OPENING_SET Bala: firstMonth - > 2027-01, pay - > 90000\.00/),
      'PAY_OPENING_SET Bala: firstMonth - > 2027-01, ptSecondHalf 690.00 > 1250.00 (From an Excel file)',
    ]);
    expect(JSON.stringify(await prisma.auditLog.findMany({ where: { companyId } }))).not.toMatch(/162000|90000|1250/);
  });

  it('a number typed between the check and the save is noticed, and a file with errors saves nobody', async () => {
    const { check, save, set, bala, list } = await company();
    const { checked } = await check([ASHA, BALA]);
    await set(bala);
    await expect(save([ASHA, BALA], { checked })).rejects.toMatchObject({ response: { code: 'CHECK_AGAIN', details: { checked: { people: 2, changed: 2 } } } });
    const wrong = [[...ASHA.slice(0, 3), 170_000, ...ASHA.slice(4)], BALA];
    expect((await check(wrong)).rows[0].problems).toMatchObject([{ code: 'MORE_THAN_PAY' }]);
    expect(await refusal(save(wrong))).toBe('409 HAS_ERRORS');
    expect((await list()).missing).toBe(1);
  });

  it('the template names who needs totals, and holds no amount', async () => {
    const { hr, owner, hire, as, asha, set, companyId } = await company();
    await set(asha);
    await hire('Director', 'E-3', { payHiddenAt: new Date() });
    await hire('Meena', 'E-4', { userId: hr.id });
    await hire('New', 'E-5', { joiningDate: parseDay('2027-01-01') });
    const partner = await hire('Partner', 'E-6');
    await prisma.hrPersonStatutory.create({ data: { companyId, employeeId: partner, notPaidFrom: parseDay('2027-01-01'), notPaidReason: 'x', version: 1, changedById: owner.id, changedAt: new Date() } });
    const read = async (user: RequestUser) => {
      const { month, file: bytes } = await as(() => totals.template(user, '2027-01'));
      const book = XLSX.read(bytes);
      return { month, sheets: book.SheetNames, rows: XLSX.utils.sheet_to_json<string[]>(book.Sheets[book.SheetNames[0]], { header: 1 }).map((cells) => cells.filter(Boolean)) };
    };
    expect(await read(hr)).toEqual({ month: '2027-01', sheets: ['Opening totals', 'How to'], rows: [HEADER, ['E-1', 'Asha'], ['E-2', 'Bala']] });
    expect((await read(owner)).rows.slice(1).map(([code]) => code)).toEqual(['E-1', 'E-2', 'E-3', 'E-4']);
  });

  it('one person is typed in, by the rules of the file, with the version of the page', async () => {
    const { asha, hr, owner, hire, set, list, story } = await company();
    expect(await set(asha)).toMatchObject({ version: 1, totals: { pay: '162000.00', ptSecondHalf: '0.00' } });
    expect(await refusal(set(asha))).toBe('409 CHANGED_MEANWHILE');
    expect(await set(asha, { version: 1 })).toMatchObject({ version: 1 });
    expect(await set(asha, { version: 1, ptSecondHalf: null })).toMatchObject({ version: 2, totals: { ptSecondHalf: null } });
    for (const [field, more] of [['payWithoutBonus', { payWithoutBonus: '162000.01' }], ['incomeTax', { incomeTax: '162000.01' }], ['ptFirstHalf', { ptFirstHalf: '1000000' }]] as const) expect(await refusal(set(asha, { version: 2, ...more }))).toBe(`400 ${field}`);
    const [hidden, own, fresh] = [await hire('Director', 'E-3', { payHiddenAt: new Date() }), await hire('Meena', 'E-4', { userId: hr.id }), await hire('New', 'E-5', { joiningDate: parseDay('2027-01-01') })];
    expect(await Promise.all([hidden, own, fresh, randomUUID()].map((id) => refusal(set(id))))).toEqual(['403 PAY_HIDDEN', '403 OWN_RECORD', '409 NOT_HERE_THEN', '404 NOT_FOUND']);
    expect((await list()).people.map(({ employee, mayChange }) => [employee.name, mayChange])).toEqual([['Asha', true], ['Bala', true], ['Meena', false]]);
    expect(await list()).toMatchObject({ tellsAll: false });
    expect(await list(owner)).toMatchObject({ tellsAll: true, missing: 3 });
    expect((await story()).filter((line) => line.includes('Asha'))).toHaveLength(2);
  });

  it('the start asks for them, up to the day before the first month', async () => {
    const { owner, companyId, hire, missing, start, save, list, hr } = await company();
    await decideCoversOnly(companyId, owner.id);
    await hire('Director', 'E-3', { payHiddenAt: new Date() });
    expect(await missing('2027-01')).toContain('Asha, Bala and Director have no opening totals up to 31 December 2026.');
    expect(await missing('2027-01', hr)).toContain('Asha and Bala have no opening totals up to 31 December 2026.');
    await expect(start()).rejects.toMatchObject({ response: { code: 'NOT_READY', details: { open: [{ code: 'SETUP_OPEN', link: '/hr/payroll/opening?month=2027-01&show=missing' }] } } });
    await save([ASHA, BALA, ['E-3', '', 1, 1, '', '', '', 1]], { user: owner });
    // Those up to December leave out a month of pay for a later start.
    expect(await missing('2027-02')).toContain('Asha, Bala and Director have no opening totals up to 31 January 2027.');
    expect((await list(hr, { firstMonth: '2027-02', show: 'missing' })).people).toHaveLength(2);
    expect(await missing('2027-01')).toEqual([]);
    expect(await start()).toMatchObject({ firstMonth: '2027-01', missing: [] });

    await hire('Later', 'E-9');
    expect(await missing()).toEqual(['Later has no opening totals up to 31 December 2026.']);
    at('2027-02-05');
    expect((await missing()).join()).not.toContain('opening totals');
    expect(await refusal(list(hr, { firstMonth: '2027-02' }))).toBe('409 OTHER_FIRST_MONTH');
    expect(await list(hr, {})).toMatchObject({ firstMonth: '2027-01', missing: 1 });
  });

  it('after the start was taken back and moved, the totals are asked for again', async () => {
    const { owner, hr, as, companyId, start, save, versionOf, check, missing } = await company();
    await decideCovers(prisma, { companyId, userId: owner.id }, '2027-01');
    await start();
    const version = await versionOf();
    await as(() => setup.takeBackStart(owner, true, version));
    await expect(start('2027-02')).rejects.toMatchObject({ response: { code: 'NOT_READY' } });
    const header = [NUMBER, 'Professional tax October 2026 to March 2027'];
    expect((await check([['E-1', 0]], hr, '2027-02', header)).rows[0].problems.map(({ column, code }) => [column, code]).slice(0, 2)).toEqual([['Salary from April 2026 to January 2027', 'NEEDED'], ['Of it without bonus and gratuity', 'NEEDED']]);
    expect(await refusal(save([['E-1', 0]], { firstMonth: '2027-02', header }))).toBe('409 HAS_ERRORS');
    expect((await missing('2027-02')).join()).toContain('opening totals');
  });

  it('who is free from professional tax is told to nobody but the Owner and HR', async () => {
    const { companyId, owner, hr, asha, login, check } = await company();
    await prisma.hrPersonStatutory.create({ data: { companyId, employeeId: asha, ptFreeReason: 'By the rule', version: 1, changedById: owner.id, changedAt: new Date() } });
    const rows = [[...ASHA.slice(0, 6), '', 1], [...BALA.slice(0, 6), '', 1]];
    const codes = async (user: RequestUser) => (await check(rows, user)).rows.map(({ problems }) => problems.map(({ code }) => code));
    for (const user of [owner, hr]) expect(await codes(user)).toEqual([[], ['TAX_NOT_SAID']]);
    expect(await codes(await login('Custom', RoleName.ADMIN))).toEqual([[], []]);
  });

  it('another company sees and changes nothing', async () => {
    const [a, b] = [await company(), await company()];
    await b.set(b.asha);
    expect(await refusal(a.as(() => totals.set(a.hr, b.asha, { firstMonth: '2027-01', pay: '1', payWithoutBonus: '1', incomeTax: '0', lastYearPay: null, ptFirstHalf: null, ptSecondHalf: null, version: 1 })))).toBe('404 NOT_FOUND');
    expect((await a.list()).people.every(({ totals: of }) => of === null)).toBe(true);
  });

  /** Without the totals. */
  async function decideCoversOnly(companyId: string, userId: string) {
    await decideCovers(prisma, { companyId, userId }, '2027-01');
    await prisma.hrOpeningTotals.deleteMany({ where: { companyId } });
  }
  it('the helper of the tests enters totals that let a start through', async () => {
    const { companyId, owner, missing } = await company();
    await enterTotals(prisma, { companyId, userId: owner.id }, '2027-01');
    expect(await missing('2027-01')).toEqual([]);
  });
});
