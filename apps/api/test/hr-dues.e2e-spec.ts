import { randomUUID } from 'node:crypto';
import { BillingCycle, type Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as XLSX from 'xlsx';
import { lockEmployee } from '../src/common/auth/staff-phones';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { runSerializableTxWithRetry } from '../src/common/utils/serializable-tx';
import { saveSecret } from '../src/modules/employees/employee-secrets';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { DueFilesService } from '../src/modules/payroll/dues/due-files.service';
import { DueListsService } from '../src/modules/payroll/dues/due-lists.service';
import { dueBooksStub } from '../src/modules/payroll/dues/due-books.testing';
import { DuesService } from '../src/modules/payroll/dues/dues.service';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { PayrollService } from '../src/modules/payroll/payroll.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/** What is due to the state for the pay, the challans, the files for PF and the lists, against the database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('Dues of the new payroll (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let dues: DuesService;
  let files: DueFilesService;
  let lists: DueListsService;
  const audit = { logRequired: jest.fn(async () => undefined) };
  const companies: string[] = [];
  let seq = 0;
  const saved = { keys: process.env.SECRET_VAULT_KEYS, active: process.env.SECRET_VAULT_ACTIVE_KEY };
  jest.setTimeout(120_000);

  const PF = 'PF-2026-11';
  const userOf = (companyId: string, role: RoleName, isHr = false) =>
    ({ id: randomUUID(), companyId, role, isHr, permissions: ['payroll:read', 'payroll:manage', 'employee:private'] }) as unknown as RequestUser;
  /** 18,000 of wages. */
  const inPf = {
    pfCover: 'PF_AND_PENSION', pfEmployeeOn: 'CEILING', pfEmployerOn: 'CEILING', pfWages: 18_000, pensionWages: 18_000, insuranceWages: 18_000, pfEmployee: 2_160, pension: 1_499, pfEmployer: 661, insurance: 90,
  } as const;

  /** A company in PF and ESI with an approved run of November 2026. `slipOf` adds a person to it. */
  async function company() {
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `DU${tag}${++seq}`, companyName: `Dues ${tag} ${seq}` } });
    companies.push(companyId);
    const since = parseDay('2026-10-01');
    await prisma.hrPayroll.create({ data: { companyId, pfRegistered: true, pfCode: 'PF1', pfSince: since, esiRegistered: true, esiCode: 'E1', esiSince: since, version: 1, changedById: randomUUID(), changedAt: new Date() } });
    const runOf = (more: Partial<Prisma.PayrollRunUncheckedCreateInput> = {}) => prisma.payrollRun.create({ data: { companyId, periodYear: 2026, periodMonth: 11, method: 'FULL', status: 'APPROVED', ...more } });
    const run = await runOf();
    /** An extra run is only there with its people. */
    const extraOf = (people: string[], more: Partial<Prisma.PayrollRunUncheckedCreateInput> = {}) => runOf({ type: 'EXTRA', people: { create: people.map((employeeId) => ({ companyId, employeeId })) }, ...more });
    const person = async (name: string, uan: string | null = `1${String(++seq).padStart(11, '0')}`) => {
      const { id } = await prisma.employee.create({ data: { companyId, employeeCode: `E-${++seq}`, name, joiningDate: parseDay('2026-01-01') } });
      if (uan) await prisma.$transaction((tx) => saveSecret(tx, { companyId, employeeId: id }, 'UAN', uan));
      return id;
    };
    const slipIn = (runId: string, employeeId: string, statutory: Partial<Prisma.PayslipStatutoryUncheckedCreateWithoutPayslipInput> = inPf) => prisma.payslip.create({
      data: {
        runId, companyId, employeeId, forYear: 2026, forMonth: 11, gross: 18_000, net: 15_840, statutory: { create: { companyId, month: parseDay('2026-11-01'), wages: 18_000, law: {}, ...statutory } },
        lines: { create: { name: 'Basic', type: 'EARNING', amount: 18_000, kind: 'BASIC', source: 'PAY', wageGroup: 'FULL', detail: { of: 'MONTH', unpaidDays: '0' } } },
      },
    });
    return { companyId, run, runOf, extraOf, person, slipIn, owner: userOf(companyId, RoleName.OWNER), hr: userOf(companyId, RoleName.SALES, true) };
  }
  const linesOf = ({ content }: { content: Buffer }) => content.toString('utf8').trim().split('\r\n').map((line) => line.split('#~#'));
  /** The clock stands still here, and what is entered later has to be later. */
  const later = () => jest.setSystemTime(Date.now() + 1000);
  const challan = (more: object = {}) => {
    later();
    return { paidOn: '2026-12-10', amount: '4000', challan: `CH-${++seq}`, key: randomUUID(), ...more };
  };
  /** As the Owner hides a pay. `before`: runs while the person is locked and not hidden yet for others. */
  const hide = ({ companyId }: { companyId: string }, employeeId: string, before: () => Promise<void> = async () => undefined) => runSerializableTxWithRetry(prisma, async (tx) => {
    await lockEmployee(tx, companyId, employeeId);
    await tx.employee.update({ where: { id: employeeId }, data: { payHiddenAt: await new PayrollService(prisma, audit as never, {} as never, {} as never).hiddenSince(tx, companyId) } });
    await before();
  });
  /** What somebody reads in the history about the payments of dues, the oldest first. */
  const historyOf = async (user: RequestUser, begins = 'PAY_DUE_PA') => {
    const { data } = await new HrHistoryService(prisma, { rulesFor: async () => ({ mayChangePeople: true }) } as never).list(user, { kind: 'pay', take: 100 });
    return data.filter(({ action }) => action.startsWith(begins)).reverse().map(({ action, changes }) => [action, Object.fromEntries(changes.map(({ field, to }) => [field, to]))] as const);
  };
  const pfOf = async (user: RequestUser) => (await dues.list(user)).find(({ id }) => id === PF)!;

  beforeAll(async () => {
    Object.assign(process.env, { SECRET_VAULT_KEYS: `due:${Buffer.alloc(32, 7).toString('base64')}`, SECRET_VAULT_ACTIVE_KEY: 'due' });
    // Before the last day of the due of November.
    jest.useFakeTimers({ now: new Date('2026-12-12T06:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'queueMicrotask', 'hrtime'] });
    prisma = new PrismaService();
    await prisma.$connect();
    dues = new DuesService(prisma, dueBooksStub());
    files = new DueFilesService(prisma, audit as never, dues);
    lists = new DueListsService(prisma, audit as never, dues);
  });
  beforeEach(() => jest.clearAllMocks());
  afterAll(async () => {
    jest.useRealTimers();
    for (const [key, value] of [['SECRET_VAULT_KEYS', saved.keys], ['SECRET_VAULT_ACTIVE_KEY', saved.active]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (!prisma) return;
    await prisma.payrollRun.deleteMany({ where: { companyId: { in: companies } } });
    await deleteTestCompanies(prisma, companies);
    await prisma.$disconnect();
  });

  it('are added up from approved runs alone, and say until when', async () => {
    const { run, extraOf, person, slipIn, hr } = await company();
    const [asha, bala] = [await person('ASHA'), await person('BALA')];
    await slipIn(run.id, asha, { ...inPf, esiWages: 18_000, esiEmployee: 135, esiEmployer: 585 });
    await slipIn(run.id, bala);
    // A second run of the month that nobody has approved.
    const extra = await extraOf([bala], { status: 'REVIEW' });
    await slipIn(extra.id, bala);
    // Twice 4,410 for PF, and the least admin charge.
    expect(await pfOf(hr)).toMatchObject({ amount: '9320.00', paid: '0.00', dueOn: '2026-12-15', state: 'OPEN', inOwnersRun: 0, openFiles: [{ what: 'MONTH', ownerOnly: false, people: 2 }] });
    expect((await dues.list(hr)).find(({ kind }) => kind === 'ESI')).toMatchObject({ amount: '720.00', openFiles: [] });
  });

  it('can be paid with several challans, each entered once, and one can be taken back', async () => {
    const { run, person, slipIn, hr } = await company();
    await slipIn(run.id, await person('ASHA'));
    const first = challan({ interest: '12' });
    await dues.pay(hr, PF, first);
    expect(await dues.pay(hr, PF, first)).toMatchObject({ paid: '4000.00', state: 'PART', payments: [{ interest: '12.00' }] });
    await expect(dues.pay(hr, PF, { ...first, amount: '1' })).rejects.toMatchObject({ response: { code: 'KEY_USED' } });
    await expect(dues.pay(hr, PF, { ...first, key: randomUUID() })).rejects.toMatchObject({ response: { code: 'CHALLAN_TWICE' } });
    await expect(dues.pay(hr, PF, challan({ paidOn: '2026-12-13' }))).rejects.toMatchObject({ response: { details: { field: 'paidOn' } } });
    // 4,410 and the least charge of 500.
    const { payments } = await dues.pay(hr, PF, challan({ amount: '910' }));
    expect(await pfOf(hr)).toMatchObject({ amount: '4910.00', state: 'PAID' });
    expect(await dues.takeBack(hr, PF, payments![0].id, 'Wrong month')).toMatchObject({ paid: '910.00', state: 'PART', payments: [{ takenBack: { reason: 'Wrong month' } }, { takenBack: null }] });
  });

  it('have a last day that can be moved with a reason, by one person at a time', async () => {
    const { run, person, slipIn, hr } = await company();
    await slipIn(run.id, await person('ASHA'));
    expect(await dues.move(hr, PF, { dueOn: '2026-12-31', reason: 'More time', version: 0 })).toMatchObject({ dueOn: '2026-12-31', dueByLaw: '2026-12-15', movedReason: 'More time', version: 1 });
    await expect(dues.move(hr, PF, { dueOn: '2027-01-05', reason: 'Once more', version: 5 })).rejects.toMatchObject({ response: { code: 'CHANGED_MEANWHILE' } });
    expect(await dues.move(hr, PF, { dueOn: null, reason: 'It was a rumour', version: 1 })).toMatchObject({ dueOn: '2026-12-15', movedReason: null, version: 2 });
  });

  it("leave out for HR whoever is in the Owner's run, and then only the Owner enters payments", async () => {
    const { companyId, run, runOf, person, slipIn, owner, hr } = await company();
    const [asha, farid] = [await person('ASHA'), await person('FARID')];
    await slipIn(run.id, asha);
    await slipIn((await runOf({ ownerOnly: true })).id, farid);
    await prisma.employee.update({ where: { id: farid }, data: { payHiddenAt: new Date() } });
    expect(await pfOf(hr)).toMatchObject({ amount: '4910.00', inOwnersRun: 1, paid: null, state: null, payments: null, openFiles: [{ what: 'MONTH', ownerOnly: false, people: 1 }] });
    await expect(dues.pay(hr, PF, challan())).rejects.toMatchObject({ response: { code: 'OWNER_ONLY' } });
    await expect(files.make(hr, PF, { what: 'MONTH', ownerOnly: true })).rejects.toMatchObject({ response: { code: 'OWNER_ONLY' } });
    expect(await pfOf(owner)).toMatchObject({ amount: '9320.00', openFiles: [{ ownerOnly: false, people: 1 }, { ownerOnly: true, people: 1 }] });
    await dues.pay(owner, PF, challan({ amount: '9320' }));
    // What the Owner did is in the history for the Owner alone.
    expect(await prisma.hrHistory.findMany({ where: { companyId, action: 'PAY_DUE_PAID' } })).toMatchObject([{ ownerOnly: true, employeeId: null }]);
    expect([await historyOf(hr), (await historyOf(owner)).map(([, { amount }]) => amount)]).toEqual([[], ['9320.00']]);
    expect(linesOf(await files.make(hr, PF, { what: 'MONTH' })).map(([, name]) => name)).toEqual(['ASHA']);
    audit.logRequired.mockClear();
    expect(linesOf(await files.make(owner, PF, { what: 'MONTH', ownerOnly: true })).map(([, name]) => name)).toEqual(['FARID']);
    expect(audit.logRequired).not.toHaveBeenCalled();
    expect((await pfOf(hr)).files).toHaveLength(1);
  });

  it('an amount that was entered before somebody was hidden is not told afterwards: what is due now, taken from it, is their pay', async () => {
    const one = await company();
    const { run, person, slipIn, owner, hr } = one;
    const [asha, bala] = [await person('ASHA'), await person('BALA')];
    await slipIn(run.id, asha);
    await slipIn(run.id, bala);
    const { payments } = await dues.pay(hr, PF, challan({ amount: '9320', interest: '12', fee: '5', challan: 'CH-A' }));
    later();
    await dues.takeBack(hr, PF, payments![0].id, 'Wrong month');
    await dues.pay(hr, PF, challan({ amount: '9320', challan: 'CH-B' }));
    expect((await historyOf(hr)).map(([, { amount }]) => amount)).toEqual(['9320.00', '9320.00', '9320.00']);

    await hide(one, bala);
    expect(await pfOf(hr)).toMatchObject({ amount: '4910.00', paid: null, payments: null });
    const told = await historyOf(hr);
    // That there was a payment, for which month and with which challan, is still there.
    expect(told.map(([action, { due, dueMonth, challan: number }]) => [action, due, dueMonth, number])).toEqual([
      ['PAY_DUE_PAID', 'PF', '2026-11', 'CH-A'], ['PAY_DUE_PAYMENT_TAKEN_BACK', 'PF', '2026-11', 'CH-A'], ['PAY_DUE_PAID', 'PF', '2026-11', 'CH-B'],
    ]);
    for (const [, changes] of told) for (const field of ['amount', 'interest', 'fee']) expect(changes).not.toHaveProperty(field);
    // Nothing else that HR gets of the due holds it either.
    expect(JSON.stringify([await dues.list(hr), told])).not.toMatch(/9320|4410/);
    expect((await historyOf(owner)).map(([, { amount }]) => amount)).toEqual(['9320.00', '9320.00', '9320.00']);
  });

  for (const state of ['approved', 'a draft']) it(`a payment from before somebody was hidden, while the run was ${state}, stays with the Owner when the run is approved again without them`, async () => {
    const one = await company();
    const { companyId, run, person, slipIn, owner, hr } = one;
    const [asha, bala] = [await person('ASHA'), await person('BALA')];
    await slipIn(run.id, asha);
    const { id: slip } = await slipIn(run.id, bala);
    const { payments } = await dues.pay(hr, PF, challan({ amount: '9320', challan: 'CH-A' }));
    const move = (status: 'DRAFT' | 'APPROVED') => prisma.payrollRun.update({ where: { id: run.id }, data: { status } });
    if (state === 'a draft') await move('DRAFT');
    await hide(one, bala);
    if (state === 'approved') await move('DRAFT');
    // Calculated again: somebody who is hidden is in no run of HR.
    await prisma.payslip.delete({ where: { id: slip } });
    await move('APPROVED');

    const due = await pfOf(hr);
    expect(due).toMatchObject({ amount: '4910.00', inOwnersRun: 0, paid: null, state: null, payments: null });
    expect(JSON.stringify(due)).not.toMatch(/9320|4410|CH-A/);
    await expect(dues.takeBack(hr, PF, payments![0].id, 'x')).rejects.toMatchObject({ status: 404 });
    expect(await pfOf(owner)).toMatchObject({ paid: '9320.00', state: 'PAID' });
    // What the Owner puts right is a newer line, and has no amount either.
    later();
    await dues.takeBack(owner, PF, payments![0].id, 'Entered again');
    // Nothing is paid now, and others do not hear what was taken back.
    expect(await pfOf(hr)).toMatchObject({ amount: '4910.00', paid: '0.00', state: 'OPEN', payments: [] });
    expect(JSON.stringify([await dues.list(hr), await historyOf(hr)])).not.toContain('9320');
    // Shown again, there is nothing to keep back.
    await prisma.employee.updateMany({ where: { companyId }, data: { payHiddenAt: null } });
    expect(await pfOf(hr)).toMatchObject({ paid: '0.00', payments: [{ amount: '9320.00' }] });
  });

  it('a payment that is entered after somebody was hidden, for a month without them, is told as always', async () => {
    const one = await company();
    const { run, person, slipIn, hr } = one;
    await slipIn(run.id, await person('ASHA'));
    await hide(one, await person('BALA'));
    expect(await dues.pay(hr, PF, challan({ amount: '4910' }))).toMatchObject({ paid: '4910.00', state: 'PAID', payments: [{ amount: '4910.00' }] });
  });

  it('a month whose run was sent back stays with its challans and files, and takes no payment until the run is approved again', async () => {
    const { run, person, slipIn, hr } = await company();
    await slipIn(run.id, await person('ASHA'));
    const { payments } = await dues.pay(hr, PF, challan({ amount: '4910' }));
    await files.make(hr, PF, { what: 'MONTH' });
    const move = (status: 'DRAFT' | 'APPROVED') => prisma.payrollRun.update({ where: { id: run.id }, data: { status } });
    await move('DRAFT');
    expect(await pfOf(hr)).toMatchObject({ waits: true, amount: '0.00', lines: [], paid: '4910.00', state: null, payments: [{ amount: '4910.00' }], openFiles: [], files: [{ people: 1 }] });
    await expect(dues.pay(hr, PF, challan())).rejects.toMatchObject({ response: { code: 'RUN_NOT_APPROVED' } });
    expect(await dues.takeBack(hr, PF, payments![0].id, 'Wrong month')).toMatchObject({ waits: true, paid: '0.00' });
    await move('APPROVED');
    expect(await pfOf(hr)).toMatchObject({ waits: false, amount: '4910.00', paid: '0.00', state: 'OPEN', files: [{ people: 1 }] });
  });

  it("a month that only the Owner had stays with the Owner when its run was sent back", async () => {
    const { run, person, slipIn, owner, hr } = await company();
    await prisma.payrollRun.update({ where: { id: run.id }, data: { ownerOnly: true } });
    await slipIn(run.id, await person('FARID'));
    await dues.pay(owner, PF, challan());
    await prisma.payrollRun.update({ where: { id: run.id }, data: { status: 'DRAFT' } });
    expect(await dues.list(hr)).toEqual([]);
    expect(await pfOf(owner)).toMatchObject({ waits: true, paid: '4000.00' });
  });

  it('what the Owner pays for a hidden person who is in no approved run stays with the Owner, on the page and in the history', async () => {
    const one = await company();
    const { run, extraOf, person, slipIn, owner, hr } = one;
    const [asha, bala] = [await person('ASHA'), await person('BALA')];
    await slipIn(run.id, asha);
    const { id: slip } = await slipIn(run.id, bala);
    await hide(one, bala);
    await prisma.payslip.delete({ where: { id: slip } });
    // One challan for everybody: twice 4,410 and the charge of 500.
    expect(await dues.pay(owner, PF, challan({ amount: '9320', holdsHidden: true }))).toMatchObject({ amount: '4910.00', paid: '9320.00', payments: [{ amount: '9320.00' }] });
    expect(await pfOf(hr)).toMatchObject({ amount: '4910.00', paid: null, state: null, payments: null });
    expect(JSON.stringify([await dues.list(hr), await historyOf(hr)])).not.toContain('9320');

    // The run of the month was sent back with everybody in it, and only one for extra pay is approved.
    await prisma.payrollRun.update({ where: { id: run.id }, data: { status: 'DRAFT' } });
    await prisma.hrDuePayment.deleteMany({ where: { companyId: one.companyId } });
    await slipIn((await extraOf([asha])).id, asha, { ...inPf, pfWages: 1_000, pensionWages: 1_000, insuranceWages: 1_000, pfEmployee: 120, pension: 83, pfEmployer: 37, insurance: 5 });
    // 245 and the charge of 500.
    expect(await pfOf(hr)).toMatchObject({ amount: '745.00', waits: false });
    await dues.pay(owner, PF, challan({ amount: '9320', holdsHidden: true }));
    expect(await pfOf(hr)).toMatchObject({ amount: '745.00', paid: null, payments: null });
  });

  /** Asha is in the run of HR. Bala is hidden and in no approved run. */
  const withHidden = async () => {
    const one = await company();
    await one.slipIn(one.run.id, await one.person('ASHA'));
    const bala = await one.person('BALA');
    await hide(one, bala);
    return { ...one, bala };
  };

  for (const last of ['the Owner', 'HR']) it(`the Owner says of each payment whether it holds hidden pay, and the order tells nothing: ${last} enters the last one`, async () => {
    const { owner, hr } = await withHidden();
    expect([(await pfOf(owner)).asksWhose, (await pfOf(hr)).asksWhose]).toEqual([true, false]);
    // Below what others see as due, and still theirs alone.
    const hidden = challan({ amount: '4410' });
    await expect(dues.pay(owner, PF, hidden)).rejects.toMatchObject({ status: 400, response: { details: { field: 'holdsHidden' } } });
    await dues.pay(owner, PF, { ...hidden, holdsHidden: true });
    expect(await pfOf(hr)).toMatchObject({ paid: null, state: null, payments: null });
    await dues.pay(...(last === 'HR' ? [hr, PF, challan({ amount: '4910' })] as const : [owner, PF, challan({ amount: '4910', holdsHidden: false })] as const));
    expect(await pfOf(hr)).toMatchObject({ amount: '4910.00', paid: null, state: null, payments: null });
    expect((await historyOf(hr)).map(([, { amount }]) => amount)).toEqual(['4910.00']);
    expect(JSON.stringify([await dues.list(hr), await historyOf(hr)])).not.toMatch(/4410|9320/);
    expect(await pfOf(owner)).toMatchObject({ paid: '9320.00' });
  });

  it('a payment of which the Owner says no is told as always, also when it is more than is due, and one that was taken back shuts nobody out', async () => {
    const { owner, hr } = await withHidden();
    const wrong = await dues.pay(owner, PF, challan({ amount: '49100', holdsHidden: true }));
    await dues.takeBack(owner, PF, wrong.payments![0].id, 'A wrong amount');
    // Twelve rupees of interest stand in the amount.
    const sent = challan({ amount: '4922', holdsHidden: false });
    await dues.pay(owner, PF, sent);
    expect(await pfOf(hr)).toMatchObject({ paid: '4922.00', state: 'PAID', payments: [{ amount: '4922.00' }] });
    expect(JSON.stringify([await dues.list(hr), await historyOf(hr)])).not.toContain('49100');
    expect((await pfOf(owner)).payments).toHaveLength(2);
    // The same once more adds nothing. With another answer it is not the same.
    await dues.pay(owner, PF, sent);
    expect((await pfOf(owner)).payments).toHaveLength(2);
    await expect(dues.pay(owner, PF, { ...sent, holdsHidden: true })).rejects.toMatchObject({ response: { code: 'KEY_USED' } });
  });

  it('asks nothing for a month in which nobody who is hidden worked here', async () => {
    const { owner, bala } = await withHidden();
    await prisma.employee.update({ where: { id: bala }, data: { joiningDate: parseDay('2026-12-01') } });
    expect((await pfOf(owner)).asksWhose).toBe(false);
    expect(await dues.pay(owner, PF, challan({ amount: '4910' }))).toMatchObject({ paid: '4910.00', state: 'PAID' });
  });

  it('somebody who is hidden in the same moment as a payment is entered: it waits, and is then for the Owner', async () => {
    const one = await company();
    const { companyId, run, person, slipIn, hr } = one;
    const [asha, bala] = [await person('ASHA'), await person('BALA')];
    await slipIn(run.id, asha);
    await slipIn(run.id, bala);
    let begun!: () => void;
    let goOn!: () => void;
    const [hasBegun, mayGoOn] = [new Promise<void>((done) => { begun = done; }), new Promise<void>((done) => { goOn = done; })];
    const hiding = hide(one, bala, async () => { begun(); await mayGoOn; });
    await hasBegun;
    const paying = dues.pay(hr, PF, challan({ amount: '9320' })).then(() => 'entered', (error: { response?: { code?: string } }) => error.response?.code);
    await new Promise((done) => setTimeout(done, 300));
    goOn();
    await hiding;
    expect(await paying).toBe('OWNER_ONLY');
    expect([await prisma.hrDuePayment.count({ where: { companyId } }), await prisma.hrHistory.count({ where: { companyId, action: 'PAY_DUE_PAID' } })]).toEqual([0, 0]);
  });

  it('a month that only the Owner has is not there for others', async () => {
    const { run, person, slipIn, owner, hr } = await company();
    await prisma.payrollRun.update({ where: { id: run.id }, data: { ownerOnly: true } });
    await slipIn(run.id, await person('FARID'));
    expect([await dues.list(hr), (await dues.list(owner)).length]).toEqual([[], 2]);
    await expect(dues.move(hr, PF, { dueOn: '2026-12-31', reason: 'x', version: 0 })).rejects.toMatchObject({ status: 404 });
    await dues.move(owner, PF, { dueOn: '2026-12-31', reason: 'More time', version: 0 });
    expect([await historyOf(hr, 'PAY_DUE_MOVED'), (await historyOf(owner, 'PAY_DUE_MOVED')).length]).toEqual([[], 1]);
  });

  it("what was paid for a month that a run of the Owner's pays too stays with the Owner once the person is shown again", async () => {
    const one = await company();
    const { companyId, run, runOf, person, slipIn, owner, hr } = one;
    const [asha, bala] = [await person('ASHA'), await person('BALA')];
    await slipIn(run.id, asha);
    const { id: slip } = await slipIn(run.id, bala);
    await dues.pay(hr, PF, challan({ amount: '9320' }));
    later();
    await files.make(hr, PF, { what: 'MONTH' });
    await hide(one, bala);
    await prisma.payslip.delete({ where: { id: slip } });
    const own = await runOf({ ownerOnly: true });
    await slipIn(own.id, bala);
    await prisma.employee.update({ where: { id: bala }, data: { payHiddenAt: null } });
    // Also while that run is a draft again.
    for (const status of ['APPROVED', 'DRAFT'] as const) {
      await prisma.payrollRun.update({ where: { id: own.id }, data: { status } });
      expect(await pfOf(hr)).toMatchObject({ amount: '4910.00', inOwnersRun: status === 'APPROVED' ? 1 : 0, paid: null, payments: null });
      const told = await historyOf(hr, 'PAY_DUE_');
      expect(told.map(([action]) => action)).toEqual(['PAY_DUE_PAID', 'PAY_DUE_FILE_MADE']);
      expect(JSON.stringify(told)).not.toMatch(/9320|employeeCount/);
      await expect(dues.pay(hr, PF, challan())).rejects.toMatchObject({ response: { code: 'OWNER_ONLY' } });
    }
    expect((await historyOf(owner)).map(([, { amount }]) => amount)).toEqual(['9320.00']);
    expect(await prisma.hrDuePayment.count({ where: { companyId } })).toBe(1);
  });

  it('after an approved return later people go into a second file, and what came on top into that of arrears', async () => {
    const { run, extraOf, person, slipIn, hr } = await company();
    const [asha, bala, noNumber] = [await person('ASHA'), await person('BALA'), await person('DEVI', null)];
    await slipIn(run.id, asha);
    await slipIn(run.id, noNumber);
    expect(await files.check(hr, PF, { what: 'MONTH' })).toMatchObject({ people: 1, stops: [], warnings: [{ code: 'NO_UAN' }] });
    const [line] = linesOf(await files.make(hr, PF, { what: 'MONTH' }));
    expect(line.slice(1)).toEqual(['ASHA', '18000', '18000', '18000', '18000', '2160', '1499', '661', '0', '0']);
    const [file] = (await pfOf(hr)).files;
    await files.approve(hr, PF, file.id, { approvedOn: '2026-12-12' });

    const extra = await extraOf([asha, bala]);
    await slipIn(extra.id, bala);
    await slipIn(extra.id, asha, { ...inPf, pfWages: 1_000, pensionWages: 1_000, insuranceWages: 1_000, pfEmployee: 120, pension: 83, pfEmployer: 37, insurance: 5 });
    // The one without a number is still in no return.
    expect((await pfOf(hr)).openFiles).toEqual([{ what: 'MONTH', ownerOnly: false, people: 2 }, { what: 'ARREARS', ownerOnly: false, people: 1 }]);
    expect(linesOf(await files.make(hr, PF, { what: 'MONTH' })).map(([, name]) => name)).toEqual(['BALA']);
    expect(linesOf(await files.make(hr, PF, { what: 'ARREARS' })).map((fields) => fields.slice(1))).toEqual([['ASHA', '1000', '1000', '1000', '120', '37', '83']]);
  });

  it('a share that only went over to the other one is no arrears: the due stays, and somebody corrects it at the portal', async () => {
    const { companyId, run, person, slipIn, hr } = await company();
    const { id: payslipId } = await slipIn(run.id, await person('ASHA'));
    await files.make(hr, PF, { what: 'MONTH' });
    const [{ id: fileId }] = (await pfOf(hr)).files;
    await files.approve(hr, PF, fileId, { approvedOn: '2026-12-12' });
    expect(await files.corrections(hr, PF)).toEqual([]);
    // The pension has ended: all of the 2,160 is for the provident fund now.
    await prisma.payslipStatutory.updateMany({ where: { companyId, payslipId }, data: { pensionWages: 0, pension: 0, pfEmployer: 2_160 } });
    expect(await pfOf(hr)).toMatchObject({ amount: '4910.00', openFiles: [] });
    expect(await files.corrections(hr, PF)).toMatchObject([{ code: 'SPLIT_ANEW', name: 'ASHA' }]);
    // Whoever makes another file of the month reads it too.
    await slipIn(run.id, await person('BALA'));
    expect(await files.check(hr, PF, { what: 'MONTH' })).toMatchObject({ people: 1, stops: [], warnings: [{ code: 'SPLIT_ANEW', name: 'ASHA' }] });
  });

  it('arrears count with the return they were made from, also when that is marked again', async () => {
    const { run, extraOf, person, slipIn, hr } = await company();
    const asha = await person('ASHA');
    await slipIn(run.id, asha);
    await files.make(hr, PF, { what: 'MONTH' });
    const [{ id: base }] = (await pfOf(hr)).files;
    const mark = (fileId: string, approvedOn: string | null) => {
      later();
      return files.approve(hr, PF, fileId, { approvedOn });
    };
    await mark(base, '2026-12-12');
    await slipIn((await extraOf([asha])).id, asha, { ...inPf, pfWages: 1_000, pensionWages: 1_000, insuranceWages: 1_000, pfEmployee: 120, pension: 83, pfEmployer: 37, insurance: 5 });
    later();
    await files.make(hr, PF, { what: 'ARREARS' });
    const arrears = (await pfOf(hr)).files.find(({ what }) => what === 'ARREARS')!.id;
    await mark(base, null);
    await expect(mark(arrears, '2026-12-12')).rejects.toMatchObject({ response: { code: 'BASE_NOT_APPROVED' } });
    await mark(base, '2026-12-12');
    expect(await mark(arrears, '2026-12-12')).toMatchObject({ openFiles: [] });
    await expect(mark(base, null)).rejects.toMatchObject({ response: { code: 'LATER_RETURN' } });
  });

  it('a UAN that is another one than in the approved return is named, and what is kept of a file does not show it', async () => {
    const { companyId, run, person, slipIn, hr } = await company();
    const asha = await person('ASHA', '100000000071');
    await slipIn(run.id, asha);
    await files.make(hr, PF, { what: 'MONTH' });
    const [{ id: fileId }] = (await pfOf(hr)).files;
    await files.approve(hr, PF, fileId, { approvedOn: '2026-12-12' });
    expect(await files.corrections(hr, PF)).toEqual([]);
    expect(JSON.stringify(await prisma.hrDueFile.findMany({ where: { companyId } }))).not.toContain('100000000071');
    await prisma.$transaction((tx) => saveSecret(tx, { companyId, employeeId: asha }, 'UAN', '100000000171'));
    expect(await files.corrections(hr, PF)).toMatchObject([{ code: 'UAN_CHANGED', employeeId: asha, name: 'ASHA' }]);
  });

  it('how many people are in a file from before somebody was hidden is for the Owner', async () => {
    const one = await company();
    const { run, person, slipIn, owner, hr } = one;
    const bala = await person('BALA');
    await slipIn(run.id, await person('ASHA'));
    await slipIn(run.id, bala);
    await files.make(hr, PF, { what: 'MONTH' });
    expect((await pfOf(hr)).files).toMatchObject([{ people: 2 }]);
    await hide(one, bala);
    const [file] = (await pfOf(hr)).files;
    expect([file.people, (await pfOf(owner)).files[0].people]).toEqual([null, 2]);
    later();
    await files.approve(hr, PF, file.id, { approvedOn: '2026-12-12' });
    const told = await historyOf(hr, 'PAY_DUE_FILE');
    expect(told.map(([action, { employeeCount }]) => [action, employeeCount])).toEqual([['PAY_DUE_FILE_MADE', undefined], ['PAY_DUE_FILE_APPROVED', undefined]]);
  });

  /** A payslip of the run of December for the month given. `lines`: earnings beside the pay, and the rows for PF as they are given. */
  const inDecember = async ({ companyId, runOf }: Awaited<ReturnType<typeof company>>, employeeId: string, slips: { month: string; pay: number; arrears?: { month: string; amount: number }; rows: { month: string; pf: Partial<Prisma.PayslipStatutoryUncheckedCreateWithoutPayslipInput> }[] }[]) => {
    const run = await runOf({ periodMonth: 12 });
    for (const { month, pay, arrears, rows } of slips) {
      await prisma.payslip.create({
        data: {
          runId: run.id, companyId, employeeId, forYear: 2026, forMonth: Number(month.slice(5)), gross: pay + (arrears?.amount ?? 0), net: pay,
          statutory: { create: rows.map((row) => ({ companyId, month: parseDay(`${row.month}-01`), wages: row.pf.pfWages ?? 0, law: {}, ...row.pf })) },
          lines: {
            create: [
              { name: 'Basic', type: 'EARNING', amount: pay, kind: 'BASIC', source: 'PAY', wageGroup: 'FULL', detail: { of: 'MONTH', unpaidDays: '0' } },
              ...(arrears ? [{ name: 'Arrears', type: 'EARNING' as const, amount: arrears.amount, kind: 'ARREARS' as const, source: 'ARREARS' as const, wageGroup: 'FULL' as const, month: parseDay(`${arrears.month}-01`), detail: { of: 'ARREARS' } }] : []),
            ],
          },
        },
      });
    }
    return run;
  };
  /** 2,000 more for a month of 18,000: PF on 20,000 is 2,400, and 1,666 of it are for the pension. */
  const more = { ...inPf, pfWages: 2_000, pensionWages: 2_000, insuranceWages: 2_000, pfEmployee: 240, pension: 167, pfEmployer: 73, insurance: 10 };

  it('arrears that a later run pays belong to their own month: to its due, and to the pay of it in the file', async () => {
    const one = await company();
    const { run, person, slipIn, hr } = one;
    const asha = await person('ASHA');
    await slipIn(run.id, asha);
    await inDecember(one, asha, [{ month: '2026-12', pay: 18_000, arrears: { month: '2026-11', amount: 2_000 }, rows: [{ month: '2026-12', pf: inPf }, { month: '2026-11', pf: more }] }]);
    // 2,400 + 734 + 1,666 + 100 and the least charge of 500.
    expect(await pfOf(hr)).toMatchObject({ amount: '5400.00', openFiles: [{ what: 'MONTH', people: 1 }] });
    // One line for the person: pay of 20,000, and PF on all of it.
    expect(linesOf(await files.make(hr, PF, { what: 'MONTH' })).map((fields) => fields.slice(1))).toEqual([['ASHA', '20000', '20000', '20000', '20000', '2400', '1666', '734', '0', '0']]);
    // The pay of December is without the arrears.
    expect(linesOf(await files.make(hr, 'PF-2026-12', { what: 'MONTH' })).map((fields) => fields.slice(1, 4))).toEqual([['ASHA', '18000', '18000']]);
  });

  it('a day that was put right and is paid before the return is no unpaid day in the file', async () => {
    const { companyId, run, extraOf, person, slipIn, hr } = await company();
    const asha = await person('ASHA');
    // 17,400 for 29 of 30 days.
    const { id: payslipId } = await slipIn(run.id, asha, { ...inPf, wages: 17_400, pfWages: 17_400, pensionWages: 17_400, insuranceWages: 17_400, pfEmployee: 2_088, pension: 1_449, pfEmployer: 639, insurance: 87 });
    await prisma.payslipLine.updateMany({ where: { payslipId }, data: { amount: 17_400, detail: { of: 'MONTH', unpaidDays: '1' } } });
    const typed = (number: number, enteredAt: string, takenOutAt: string | null) => prisma.hrPayInput.create({
      data: { companyId, employeeId: asha, month: parseDay('2026-11-01'), kind: 'UNPAID_DAYS', number, reason: 'Absent', key: randomUUID(), enteredById: randomUUID(), enteredAt: new Date(enteredAt), ...(takenOutAt && { takenOutById: randomUUID(), takenOutAt: new Date(takenOutAt) }) },
    });
    await typed(1, '2026-11-30T06:00:00Z', '2026-12-07T06:00:00Z');
    const line = async () => linesOf(await files.make(hr, PF, { what: 'MONTH' })).map((fields) => fields.slice(1));
    // Not paid yet, so the day is still one without pay.
    expect(await line()).toEqual([['ASHA', '17400', '17400', '17400', '17400', '2088', '1449', '639', '1', '0']]);

    const extra = await extraOf([asha], { periodMonth: 12, reviewedAt: new Date('2026-12-08T06:00:00Z') });
    await prisma.payslip.create({
      data: {
        runId: extra.id, companyId, employeeId: asha, forYear: 2026, forMonth: 12, gross: 600, net: 528,
        statutory: { create: { ...inPf, companyId, month: parseDay('2026-11-01'), wages: 600, law: {}, pfWages: 600, pensionWages: 600, insuranceWages: 600, pfEmployee: 72, pension: 50, pfEmployer: 22, insurance: 3 } },
        lines: { create: { name: 'Arrears', type: 'EARNING', amount: 600, kind: 'ARREARS', source: 'ARREARS', wageGroup: 'FULL', month: parseDay('2026-11-01'), detail: { of: 'ARREARS' } } },
      },
    });
    const whole = [['ASHA', '18000', '18000', '18000', '18000', '2160', '1499', '661', '0', '0']];
    expect(await line()).toEqual(whole);
    // Typed after that run, so no pay goes by it yet.
    await typed(2, '2026-12-09T06:00:00Z', null);
    expect(await line()).toEqual(whole);
  });

  it('a month from attendance has the unpaid days that counted when the later run was made', async () => {
    const { companyId, run, extraOf, person, slipIn, hr } = await company();
    const asha = await person('ASHA');
    const closed = { divisor: 30, cutMinutes: 960, isCapped: false, isAbsent: false, oneDayPay: 'MONTH_DAYS', cutsLate: false };
    // 16,800 for 28 of 30 days.
    const { id: payslipId } = await slipIn(run.id, asha, { ...inPf, wages: 16_800, pfWages: 16_800, pensionWages: 16_800, insuranceWages: 16_800, pfEmployee: 2_016, pension: 1_399, pfEmployer: 617, insurance: 84 });
    await prisma.payslipLine.updateMany({ where: { payslipId }, data: { amount: 16_800, detail: { of: 'MONTH', unpaidDays: '2', employed: { from: '2026-11-01', to: '2026-11-30' }, closed } } });
    const payOf = (date: string, unpaidHalves: 0 | 2) => ({ date, employed: true, kind: 'SHIFT', unpaidHalves, absentHalves: 0, paidLeaveHalves: 0, leaveKind: null, dueMinutes: 480, unpaidHalfMinutes: unpaidHalves * 240, normalMinutes: 480 - unpaidHalves * 240 });
    const dates = Array.from({ length: 30 }, (_, at) => `2026-11-${String(at + 1).padStart(2, '0')}`);
    await prisma.hrMonthLock.create({
      data: {
        companyId, month: parseDay('2026-11-01'), key: randomUUID(), lockedAt: new Date('2026-12-02T06:00:00Z'),
        days: { create: dates.map((date) => ({ companyId, employeeId: asha, date: parseDay(date), day: {}, pay: payOf(date, ['2026-11-10', '2026-11-11'].includes(date) ? 2 : 0) })) },
      } as never,
    });
    const putRight = (date: string, enteredAt: string) => prisma.hrPaidDayChange.create({ data: { companyId, employeeId: asha, date: parseDay(date), first: 'PRESENT', second: 'PRESENT', pay: payOf(date, 0), reason: 'Was here', enteredAt: new Date(enteredAt) } });
    const unpaid = async () => linesOf(await files.make(hr, PF, { what: 'MONTH' })).map((fields) => fields.slice(-2)[0]);
    await putRight('2026-11-10', '2026-12-07T06:00:00Z');
    // Put right, but not paid yet.
    expect(await unpaid()).toEqual(['2']);

    const extra = await extraOf([asha], { periodMonth: 12, reviewedAt: new Date('2026-12-08T06:00:00Z') });
    await prisma.payslip.create({
      data: {
        runId: extra.id, companyId, employeeId: asha, forYear: 2026, forMonth: 12, gross: 600, net: 528,
        statutory: { create: { ...inPf, companyId, month: parseDay('2026-11-01'), wages: 600, law: {}, pfWages: 600, pensionWages: 600, insuranceWages: 600, pfEmployee: 72, pension: 50, pfEmployer: 22, insurance: 3 } },
        lines: { create: { name: 'Arrears', type: 'EARNING', amount: 600, kind: 'ARREARS', source: 'ARREARS', wageGroup: 'FULL', month: parseDay('2026-11-01'), detail: { of: 'ARREARS' } } },
      },
    });
    expect(await unpaid()).toEqual(['1']);
    // The other day was put right after that run, so no pay goes by it yet.
    await putRight('2026-11-11', '2026-12-09T06:00:00Z');
    expect(await unpaid()).toEqual(['1']);
  });

  it('arrears for a month whose return is approved go into the file of arrears', async () => {
    const one = await company();
    const { run, person, slipIn, hr } = one;
    const asha = await person('ASHA');
    await slipIn(run.id, asha);
    await files.make(hr, PF, { what: 'MONTH' });
    await files.approve(hr, PF, (await pfOf(hr)).files[0].id, { approvedOn: '2026-12-12' });
    await inDecember(one, asha, [{ month: '2026-12', pay: 18_000, arrears: { month: '2026-11', amount: 2_000 }, rows: [{ month: '2026-12', pf: inPf }, { month: '2026-11', pf: more }] }]);
    expect((await pfOf(hr)).openFiles).toEqual([{ what: 'ARREARS', ownerOnly: false, people: 1 }]);
    expect(linesOf(await files.make(hr, PF, { what: 'ARREARS' })).map((fields) => fields.slice(1))).toEqual([['ASHA', '2000', '2000', '2000', '240', '73', '167']]);
  });

  it('a month that only a later run pays is a due of its own, and waits when that run is sent back', async () => {
    const one = await company();
    const { run, person, hr } = one;
    // Nobody was in the run of November.
    await prisma.payrollRun.delete({ where: { id: run.id } });
    const december = await inDecember(one, await person('BALA'), [{ month: '2026-11', pay: 18_000, rows: [{ month: '2026-11', pf: inPf }] }, { month: '2026-12', pay: 18_000, rows: [{ month: '2026-12', pf: inPf }] }]);
    // 4,410 and 500 in each month.
    expect((await dues.list(hr)).filter(({ kind }) => kind === 'PF').map(({ month, amount }) => [month, amount])).toEqual([['2026-11', '4910.00'], ['2026-12', '4910.00']]);
    await dues.pay(hr, PF, challan({ amount: '4910' }));
    await prisma.payrollRun.update({ where: { id: december.id }, data: { status: 'DRAFT' } });
    expect(await pfOf(hr)).toMatchObject({ waits: true, amount: '0.00', paid: '4910.00', state: null });
  });

  it('a run in which only somebody hidden is left is not there for others, and neither are its dues', async () => {
    const one = await company();
    const { run, person, slipIn, owner, hr } = one;
    const bala = await person('BALA');
    await slipIn(run.id, bala);
    await hide(one, bala);
    expect(await pfOf(owner)).toMatchObject({ amount: '4910.00', inOwnersRun: 1 });
    expect(await dues.list(hr)).toEqual([]);
    await expect(dues.pay(hr, PF, challan())).rejects.toMatchObject({ status: 404 });
  });

  it('two files of the same people cannot both be approved', async () => {
    const { run, person, slipIn, hr } = await company();
    await slipIn(run.id, await person('ASHA'));
    for (let times = 0; times < 2; times++) await files.make(hr, PF, { what: 'MONTH' });
    const [second, first] = (await pfOf(hr)).files;
    await files.approve(hr, PF, first.id, { approvedOn: '2026-12-12' });
    await expect(files.approve(hr, PF, second.id, { approvedOn: '2026-12-12' })).rejects.toMatchObject({ response: { code: 'ALREADY_FILED' } });
    await expect(files.make(hr, PF, { what: 'MONTH' })).rejects.toMatchObject({ response: { code: 'NOTHING_OPEN' } });
    await files.approve(hr, PF, first.id, { approvedOn: null });
    expect(await files.approve(hr, PF, second.id, { approvedOn: '2026-12-12' })).toMatchObject({ openFiles: [] });
  });

  describe('professional tax, the welfare fund and income tax', () => {
    type Of = Awaited<ReturnType<typeof company>>;
    type Line = Prisma.PayslipLineCreateWithoutPayslipInput;
    const HALF = 'PROFESSIONAL-2026-10';
    const takenFrom = (kind: 'PROFESSIONAL_TAX' | 'INCOME_TAX' | 'WELFARE_FUND', name: string, amount: number, detail?: object): Line => ({ name, type: 'DEDUCTION', kind, source: 'RULE', amount, detail: detail as Prisma.InputJsonObject | undefined });
    const placeOf = ({ companyId }: Of, name: string, kind: 'TOWN' | 'CHENNAI' | 'VILLAGE') => prisma.hrLocalBody.create({ data: { companyId, name, kind }, select: { id: true, name: true } });
    const ptLine = (place: { id: string; name: string }, amount: number, income: number) =>
      takenFrom('PROFESSIONAL_TAX', 'Professional tax', amount, { of: 'PROFESSIONAL_TAX', halfYear: '2026-10-01', place, income, amount, taken: '0.00', chosen: false, law: {} });
    /** 18,000 of taxable pay in a month. */
    const slip = ({ companyId }: Of, runId: string, employeeId: string, forMonth: number, lines: Line[], statutory: Partial<Prisma.PayslipStatutoryUncheckedCreateWithoutPayslipInput> = {}, forYear = 2026) => prisma.payslip.create({
      data: {
        runId, companyId, employeeId, forYear, forMonth, gross: 18_000, net: 18_000, statutory: { create: { companyId, month: parseDay(`${forYear}-${String(forMonth).padStart(2, '0')}-01`), wages: 18_000, law: {}, ...statutory } },
        lines: { create: [{ name: 'Basic', type: 'EARNING', amount: 18_000, kind: 'BASIC', source: 'PAY', wageGroup: 'FULL', taxable: true }, ...lines] },
      },
    });
    const dueOf = async (user: RequestUser, id: string) => (await dues.list(user)).find((due) => due.id === id);
    const rowsOf = ({ content }: { content: Buffer }) => XLSX.utils.sheet_to_json<(string | number)[]>(Object.values(XLSX.read(content).Sheets)[0], { header: 1, defval: '' });

    it('are added up by their half-year, their year and the month of the payment, and are not there without an amount', async () => {
      const one = await company();
      const { run, runOf, person, hr } = one;
      const [madurai, melur] = [await placeOf(one, 'Madurai', 'TOWN'), await placeOf(one, 'Melur', 'VILLAGE')];
      const [asha, bala] = [await person('ASHA'), await person('BALA')];
      await slip(one, run.id, asha, 11, [ptLine(madurai, 1_250, 108_000), takenFrom('INCOME_TAX', 'Income tax', 1_000)]);
      await slip(one, run.id, bala, 11, []);
      expect((await dues.list(hr)).map(({ id }) => id)).toEqual([PF, 'INCOME-2026-12', HALF, 'ESI-2026-11']);
      const december = await runOf({ periodMonth: 12 });
      await slip(one, december.id, asha, 12, [takenFrom('WELFARE_FUND', 'Welfare fund', 20)], { welfareEmployee: 20, welfareEmployer: 40 });
      await slip(one, december.id, bala, 12, [ptLine(melur, 300, 57_000)], { welfareEmployer: 40 });
      expect(await dueOf(hr, HALF)).toMatchObject({
        kind: 'PROFESSIONAL_TAX', month: '2026-10', amount: '1550.00', dueOn: '2027-02-15', paid: '0.00', state: 'OPEN', openFiles: [],
        lines: [{ name: 'Madurai', amount: '1250.00', placeId: madurai.id, dueOn: '2027-03-31' }, { name: 'Melur', amount: '300.00', placeId: melur.id, dueOn: '2027-02-15' }],
      });
      expect(await dueOf(hr, 'WELFARE-2026-12')).toMatchObject({ amount: '100.00', dueOn: '2027-01-31', lines: [{ amount: '20.00' }, { amount: '80.00' }] });
      // The pay of November is due on 5 December.
      expect(await dueOf(hr, 'INCOME-2026-12')).toMatchObject({ amount: '1000.00', dueOn: '2027-01-07' });
    });

    it('take a challan and another last day as PF does', async () => {
      const one = await company();
      const { run, person, hr } = one;
      await slip(one, run.id, await person('ASHA'), 11, [ptLine(await placeOf(one, 'Madurai', 'TOWN'), 1_250, 108_000)]);
      const { payments } = await dues.pay(hr, HALF, challan({ amount: '1250' }));
      expect(await dueOf(hr, HALF)).toMatchObject({ paid: '1250.00', state: 'PAID' });
      later();
      expect(await dues.takeBack(hr, HALF, payments![0].id, 'Wrong office')).toMatchObject({ paid: '0.00', state: 'OPEN' });
      expect(await dues.move(hr, HALF, { dueOn: '2027-04-15', reason: 'More time', version: 0 })).toMatchObject({ dueOn: '2027-04-15', dueByLaw: '2027-03-31' });
      expect((await historyOf(hr)).map(([action, { due, dueHalfYear, amount }]) => [action, due, dueHalfYear, amount])).toEqual([
        ['PAY_DUE_PAID', 'PROFESSIONAL_TAX', '2026-10', '1250.00'], ['PAY_DUE_PAYMENT_TAKEN_BACK', 'PROFESSIONAL_TAX', '2026-10', '1250.00'],
      ]);
      // Sent back: the challan stays, and nothing new is entered.
      await prisma.payrollRun.update({ where: { id: run.id }, data: { status: 'DRAFT' } });
      expect(await dueOf(hr, HALF)).toMatchObject({ waits: true, amount: '0.00', state: null, payments: [{ takenBack: { reason: 'Wrong office' } }] });
      await expect(dues.pay(hr, HALF, challan())).rejects.toMatchObject({ response: { code: 'RUN_NOT_APPROVED' } });
    });

    it('income tax goes by the month in which somebody was paid, and by the day on which the pay is due until then', async () => {
      const one = await company();
      const { companyId, run, person, hr } = one;
      const [asha, bala] = [await person('ASHA'), await person('BALA')];
      await slip(one, run.id, asha, 11, [takenFrom('INCOME_TAX', 'Income tax', 1_000)]);
      await slip(one, run.id, bala, 11, [takenFrom('INCOME_TAX', 'Income tax', 700)]);
      const incomeTax = async () => (await dues.list(hr)).filter(({ kind }) => kind === 'INCOME_TAX').map(({ month, amount, dueOn }) => [month, amount, dueOn]);
      // The pay of November is due on 5 December.
      expect(await incomeTax()).toEqual([['2026-12', '1700.00', '2027-01-07']]);
      const account = { companyId, runId: run.id, employeeId: asha, amount: 17_000, changedById: randomUUID(), changedAt: new Date(), createdAt: new Date() };
      const { id } = await prisma.hrPayment.create({ data: { ...account, state: 'PAID', how: 'CASH', paidOn: parseDay('2026-11-30') } });
      expect(await incomeTax()).toEqual([['2026-11', '1000.00', '2026-12-07'], ['2026-12', '700.00', '2027-01-07']]);
      // The money came back, so she is not paid yet.
      await prisma.hrPayment.update({ where: { id }, data: { state: 'CAME_BACK', undoneOn: parseDay('2026-12-02'), reason: 'Account closed' } });
      await prisma.hrPayment.create({ data: { ...account, state: 'OPEN' } });
      expect(await incomeTax()).toEqual([['2026-12', '1700.00', '2027-01-07']]);
    });

    it('until somebody is paid, income tax of a leaver run goes by the due day of that run, and that of an extra run by the pay day of its month', async () => {
      const one = await company();
      const { companyId, runOf, extraOf, person, hr } = one;
      const [asha, bala] = [await person('ASHA'), await person('BALA')];
      const last = await runOf({ type: 'LEAVER', periodMonth: 12, lastDay: parseDay('2026-12-11'), people: { create: [{ companyId, employeeId: asha }] } });
      await slip(one, last.id, asha, 12, [takenFrom('INCOME_TAX', 'Income tax', 5_000)]);
      await slip(one, (await extraOf([bala], { periodMonth: 12 })).id, bala, 12, [takenFrom('INCOME_TAX', 'Income tax', 300)]);
      // The last pay is due two working days after 11 December, and the pay of December on 5 January.
      expect((await dues.list(hr)).filter(({ kind }) => kind === 'INCOME_TAX').map(({ month, amount, dueOn }) => [month, amount, dueOn])).toEqual([['2026-12', '5000.00', '2027-01-07'], ['2027-01', '300.00', '2027-02-07']]);
    });

    it('a draft that was given up, a leaver or an extra run without people, keeps no due waiting', async () => {
      const one = await company();
      const { run, runOf, extraOf, person, hr } = one;
      const asha = await person('ASHA');
      const { id: payslipId } = await slip(one, run.id, asha, 11, [takenFrom('INCOME_TAX', 'Income tax', 1_000)]);
      await dues.pay(hr, 'INCOME-2026-12', challan({ amount: '1000' }));
      await prisma.payslipLine.deleteMany({ where: { payslipId, kind: 'INCOME_TAX' } });
      await runOf({ type: 'LEAVER', lastDay: parseDay('2026-11-30'), status: 'DRAFT' });
      await runOf({ type: 'EXTRA', status: 'DRAFT' });
      expect(await dueOf(hr, 'INCOME-2026-12')).toMatchObject({ waits: false, amount: '0.00', paid: '1000.00', state: 'PAID' });
      // One with somebody in it can still bring some.
      await extraOf([asha], { status: 'DRAFT' });
      expect(await dueOf(hr, 'INCOME-2026-12')).toMatchObject({ waits: true, state: null });
    });

    it("the history tells others no amount of income tax for a month in which a run of the Owner's was paid, however late", async () => {
      const one = await company();
      const { companyId, run, runOf, person, owner, hr } = one;
      await slip(one, run.id, await person('ASHA'), 11, [takenFrom('INCOME_TAX', 'Income tax', 1_000)]);
      await dues.pay(hr, 'INCOME-2026-12', challan({ amount: '1000' }));
      const farid = await person('FARID');
      const own = await runOf({ periodMonth: 10, ownerOnly: true });
      await slip(one, own.id, farid, 10, [takenFrom('INCOME_TAX', 'Income tax', 700)]);
      const amounts = async (user: RequestUser) => (await historyOf(user)).map(([action, { amount }]) => [action, amount]);
      // The pay of October was due in November.
      expect(await amounts(hr)).toEqual([['PAY_DUE_PAID', '1000.00']]);
      const paid = { companyId, runId: own.id, employeeId: farid, amount: 17_300, how: 'CASH', paidOn: parseDay('2026-12-10'), changedById: randomUUID(), changedAt: new Date(), createdAt: new Date() } as const;
      const { id } = await prisma.hrPayment.create({ data: { ...paid, state: 'PAID' } });
      expect([await amounts(hr), await amounts(owner)]).toEqual([[['PAY_DUE_PAID', undefined]], [['PAY_DUE_PAID', '1000.00']]]);
      // Also once the money came back.
      await prisma.hrPayment.update({ where: { id }, data: { state: 'CAME_BACK', undoneOn: parseDay('2026-12-11'), reason: 'Account closed' } });
      expect(await amounts(hr)).toEqual([['PAY_DUE_PAID', undefined]]);
    });

    it('a month that a later run pays: its income tax goes with that run, and the list has a row for each month', async () => {
      const one = await company();
      const { runOf, person, hr } = one;
      const asha = await person('ASHA');
      const december = await runOf({ periodMonth: 12 });
      const arrears = (month: string): Line => ({
        name: 'Arrears', type: 'EARNING', kind: 'ARREARS', source: 'ARREARS', amount: 2_000, wageGroup: 'FULL', taxable: true, month: parseDay(month),
        detail: { of: 'ARREARS', should: '20000.00', paid: '18000.00', givenUp: '0.00', counts: '2000.00', forPt: '2000.00', taxable: '1500.00', parts: [], withOwners: false },
      });
      await slip(one, december.id, asha, 11, [takenFrom('INCOME_TAX', 'Income tax', 400)]);
      await slip(one, december.id, asha, 12, [arrears('2026-10-01'), takenFrom('INCOME_TAX', 'Income tax', 600)]);
      // The pay of December is due on 5 January.
      expect((await dues.list(hr)).filter(({ kind }) => kind === 'INCOME_TAX')).toMatchObject([{ month: '2027-01', amount: '1000.00', dueOn: '2027-02-07' }]);
      const rows = rowsOf(await lists.make(hr, 'INCOME-2027-01', { format: 'xlsx' })).slice(1).map((row) => row.slice(3));
      // Of the arrears 1,500 are taxable.
      expect(rows).toEqual([['November 2026', 18_000, 400], ['December 2026', 19_500, 600]]);
    });

    it('a due waits when the run that is sent back paid its month late, though the run of that month is approved', async () => {
      const one = await company();
      const { run, runOf, person, slipIn, hr } = one;
      const [asha, bala] = [await person('ASHA'), await person('BALA')];
      // Asha is not in ESI. Bala was left out of November, and comes with December.
      await slipIn(run.id, asha);
      const december = await runOf({ periodMonth: 12 });
      await slip(one, december.id, bala, 11, [], { esiWages: 18_000, esiEmployee: 135, esiEmployer: 585 });
      expect(await dueOf(hr, 'ESI-2026-11')).toMatchObject({ amount: '720.00', state: 'OPEN' });
      await dues.pay(hr, 'ESI-2026-11', challan({ amount: '720' }));
      await prisma.payrollRun.update({ where: { id: december.id }, data: { status: 'DRAFT' } });
      expect(await dueOf(hr, 'ESI-2026-11')).toMatchObject({ waits: true, amount: '0.00', paid: '720.00', state: null });
    });

    it('that fall to 0 by a correction after they were paid are paid, and do not wait for a run', async () => {
      const one = await company();
      const { companyId, run, person, slipIn, hr } = one;
      const { id: payslipId } = await slip(one, run.id, await person('ASHA'), 11, [takenFrom('INCOME_TAX', 'Income tax', 1_000), ptLine(await placeOf(one, 'Madurai', 'TOWN'), 1_250, 108_000)]);
      await slipIn(run.id, await person('BALA'), { ...inPf, esiWages: 18_000, esiEmployee: 135, esiEmployer: 585 });
      const paid = [['INCOME-2026-12', '1000'], [HALF, '1250'], ['ESI-2026-11', '720']] as const;
      for (const [id, amount] of paid) await dues.pay(hr, id, challan({ amount }));
      const status = (to: 'DRAFT' | 'APPROVED') => prisma.payrollRun.update({ where: { id: run.id }, data: { status: to } });
      await status('DRAFT');
      for (const [id, amount] of paid) expect(await dueOf(hr, id)).toMatchObject({ waits: true, paid: `${amount}.00`, state: null });
      // Approved again without them.
      await prisma.payslipLine.deleteMany({ where: { payslipId, type: 'DEDUCTION' } });
      await prisma.payslipStatutory.updateMany({ where: { companyId }, data: { esiWages: null, esiEmployee: null, esiEmployer: null } });
      await status('APPROVED');
      for (const [id, amount] of paid) expect(await dueOf(hr, id)).toMatchObject({ waits: false, amount: '0.00', paid: `${amount}.00`, state: 'PAID', payments: [{ amount: `${amount}.00` }] });
    });

    it('professional tax waits when the run that took it is sent back, though those of the other months are approved', async () => {
      const one = await company();
      const { run, runOf, person, owner, hr } = one;
      const asha = await person('ASHA');
      await slip(one, (await runOf({ periodMonth: 10 })).id, asha, 10, []);
      await slip(one, run.id, asha, 11, []);
      await slip(one, (await runOf({ periodMonth: 12 })).id, asha, 12, []);
      const january = await runOf({ periodYear: 2027, periodMonth: 1 });
      const { id: payslipId } = await slip(one, january.id, asha, 1, [ptLine(await placeOf(one, 'Madurai', 'TOWN'), 1_250, 108_000)], {}, 2027);
      await dues.pay(hr, HALF, challan({ amount: '1250' }));
      const status = (id: string, to: 'DRAFT' | 'REVIEW' | 'APPROVED') => prisma.payrollRun.update({ where: { id }, data: { status: to } });
      for (const to of ['DRAFT', 'REVIEW'] as const) {
        await status(january.id, to);
        expect(await dueOf(hr, HALF)).toMatchObject({ waits: true, amount: '0.00', paid: '1250.00', state: null });
        await expect(dues.pay(hr, HALF, challan())).rejects.toMatchObject({ response: { code: 'RUN_NOT_APPROVED' } });
      }
      // Approved again without the tax: then nothing is owed.
      await prisma.payslipLine.deleteMany({ where: { payslipId, kind: 'PROFESSIONAL_TAX' } });
      await status(january.id, 'APPROVED');
      expect(await dueOf(hr, HALF)).toMatchObject({ waits: false, amount: '0.00', paid: '1250.00', state: 'PAID' });
      // A draft of the Owner's own run says nothing to others.
      await runOf({ periodYear: 2027, periodMonth: 2, ownerOnly: true, status: 'DRAFT' });
      expect([(await dueOf(owner, HALF))?.waits, (await dueOf(hr, HALF))?.waits]).toEqual([true, false]);
    });

    it('a village and a town in one due: late only by what had to be paid until then, unless somebody moved the day of all', async () => {
      const one = await company();
      const { run, person, hr } = one;
      const [madurai, melur] = [await placeOf(one, 'Madurai', 'TOWN'), await placeOf(one, 'Melur', 'VILLAGE')];
      await slip(one, run.id, await person('ASHA'), 11, [ptLine(madurai, 1_250, 108_000)]);
      await slip(one, run.id, await person('BALA'), 11, [ptLine(melur, 300, 57_000)]);
      const now = Date.now();
      const on = async (day: string) => {
        jest.setSystemTime(new Date(`${day}T06:00:00Z`));
        const { state, dueOn } = (await dueOf(hr, HALF))!;
        return [state, dueOn];
      };
      try {
        expect([await on('2027-02-15'), await on('2027-02-16')]).toEqual([['OPEN', '2027-02-15'], ['LATE', '2027-02-15']]);
        await dues.pay(hr, HALF, challan({ amount: '300', challan: '112' }));
        // Of 1,550, the 1,250 of the town are open until the end of March.
        expect([await on('2027-02-16'), await on('2027-04-01')]).toEqual([['PART', '2027-03-31'], ['LATE', '2027-03-31']]);
        // The other office can give the same number.
        await expect(dues.pay(hr, HALF, challan({ amount: '1250', challan: '112' }))).rejects.toMatchObject({ response: { code: 'CHALLAN_TWICE', message: expect.stringMatching(/add the place to the number/) } });
        await dues.move(hr, HALF, { dueOn: '2027-04-20', reason: 'More time', version: 0 });
        // The day that the page showed before, with the 300 paid.
        const [line] = await prisma.hrHistory.findMany({ where: { companyId: one.companyId, action: 'PAY_DUE_MOVED' } });
        expect(line.changes).toContainEqual({ field: 'dueOn', from: '2027-03-31', to: '2027-04-20' });
        expect([await on('2027-04-20'), await on('2027-04-21')]).toEqual([['PART', '2027-04-20'], ['LATE', '2027-04-20']]);
      } finally {
        jest.setSystemTime(now);
      }
    });

    it('a day that the Owner moves tells others neither of a due nor of a place that only somebody hidden has', async () => {
      const one = await company();
      const { companyId, run, person, owner, hr } = one;
      const bala = await person('BALA');
      await slip(one, run.id, await person('ASHA'), 11, [ptLine(await placeOf(one, 'Madurai', 'TOWN'), 1_250, 108_000)]);
      await slip(one, run.id, bala, 11, [ptLine(await placeOf(one, 'Melur', 'VILLAGE'), 300, 57_000), takenFrom('INCOME_TAX', 'Income tax', 700)]);
      await hide(one, bala);
      later();
      await dues.move(owner, 'INCOME-2026-12', { dueOn: '2027-01-15', reason: 'More time', version: 0 });
      expect(await historyOf(hr, 'PAY_DUE_MOVED')).toEqual([]);
      expect([(await dueOf(owner, HALF))?.dueOn, (await dueOf(hr, HALF))?.dueOn]).toEqual(['2027-02-15', '2027-03-31']);
      later();
      await dues.move(owner, HALF, { dueOn: '2027-04-20', reason: 'More time', version: 0 });
      const [line] = await prisma.hrHistory.findMany({ where: { companyId, action: 'PAY_DUE_MOVED', ownerOnly: false } });
      expect(line.changes).toContainEqual({ field: 'dueOn', from: '2027-03-31', to: '2027-04-20' });
    });

    it('the list for the welfare fund names who counts and has no share in the amount', async () => {
      const one = await company();
      const { companyId, runOf, person, hr } = one;
      const [asha, bala, chitra, farid, geeta] = [await person('ASHA'), await person('BALA'), await person('CHITRA'), await person('FARID'), await person('GEETA')];
      const december = await runOf({ periodMonth: 12 });
      for (const id of [asha, bala, chitra]) await slip(one, december.id, id, 12, [], { welfareEmployee: 20, welfareEmployer: 40 });
      // A supervisor whose run is not approved yet, and somebody who is paid elsewhere.
      await prisma.hrJobLine.create({ data: { companyId, employeeId: farid, employmentType: 'FULL_TIME', legalGroup: 'SUPERVISOR', applied: true } });
      await prisma.hrPersonStatutory.create({ data: { companyId, employeeId: geeta, notPaidFrom: parseDay('2026-10-01'), notPaidReason: 'Paid by the family', version: 1, changedById: randomUUID(), changedAt: new Date() } });
      const rows = async () => rowsOf(await lists.make(hr, 'WELFARE-2026-12', { format: 'xlsx' })).slice(1).map(([what, people, , why]) => [what, people, why]);
      expect(await dueOf(hr, 'WELFARE-2026-12')).toMatchObject({ amount: '180.00' });
      expect(await rows()).toEqual([
        ['Employees on the last day', 5, ''], ['Left out of the fund', 0, ''], ['Share not taken from the pay', 2, ''], ['Share taken from the pay', 3, ''],
        ['Not in the amount: FARID', '', 'No approved payslip for December 2026'], ['Not in the amount: GEETA', '', 'Not paid through payroll'],
      ]);
      // The approved run has paid nothing for the supervisor, so the wages are higher.
      await slip(one, december.id, farid, 12, []);
      expect((await rows()).slice(1, 6)).toEqual([
        ['Left out of the fund', 1, ''], ['Share not taken from the pay', 1, ''], ['Share taken from the pay', 3, ''],
        ['Left out: FARID', '', 'Supervisor with higher wages'], ['Not in the amount: GEETA', '', 'Not paid through payroll'],
      ]);
    });

    it('the list for the welfare fund is made when a run took it, though the records of now have too few people', async () => {
      const one = await company();
      const { runOf, person, hr } = one;
      const december = await runOf({ periodMonth: 12 });
      for (const name of ['ASHA', 'BALA', 'CHITRA']) await slip(one, december.id, await person(name), 12, [], { welfareEmployee: 20, welfareEmployer: 40 });
      // Four, and the fund is for five and more. A fifth one had been there when the run was made.
      await person('DEVI');
      const rows = rowsOf(await lists.make(hr, 'WELFARE-2026-12', { format: 'xlsx' }));
      expect(rows.slice(1, 5).map(([, count]) => count)).toEqual([4, 0, 1, 3]);
      expect(rows[5][0]).toBe('Not in the amount: DEVI');
    });

    it('professional tax of the half-year in which the new payroll began says what is not in it, on the page and in the list', async () => {
      const one = await company();
      const { companyId, run, person, hr } = one;
      const place = await placeOf(one, 'Madurai', 'TOWN');
      await slip(one, run.id, await person('ASHA'), 11, [ptLine(place, 1_250, 108_000)]);
      const beginsWith = (day: string) => prisma.hrPayroll.update({ where: { companyId }, data: { firstMonth: parseDay(day) } });
      const list = async () => rowsOf(await lists.make(hr, HALF, { format: 'xlsx', placeId: place.id })).slice(2).map(([first]) => first);
      await beginsWith('2026-11-01');
      expect([(await dueOf(hr, HALF))?.takenBefore, (await pfOf(hr)).takenBefore]).toEqual(['2026-11', null]);
      expect(await list()).toEqual(['Tax that was taken before November 2026 is not in this amount.']);
      await beginsWith('2026-10-01');
      expect([(await dueOf(hr, HALF))?.takenBefore, await list()]).toEqual([null, []]);
    });

    // Of ASHA, whom HR sees, and of BALA, who is hidden later. The third is what both are.
    const HIDDEN = [
      ['professional tax', HALF, 11, 1_250, 690, 1_940], ['the welfare fund', 'WELFARE-2026-12', 12, 60, 60, 120], ['income tax', 'INCOME-2026-12', 11, 1_000, 700, 1_700],
    ] as const;
    for (const [name, id, forMonth, seen, hiddenPart, whole] of HIDDEN) it(`${name} of somebody hidden is told to nobody but the Owner, also from a payment of before and after the run was sent back`, async () => {
      const one = await company();
      const { companyId, runOf, person, owner, hr } = one;
      const run = forMonth === 11 ? one.run : await runOf({ periodMonth: 12 });
      const place = await placeOf(one, 'Madurai', 'TOWN');
      const [asha, bala] = [await person('ASHA'), await person('BALA')];
      const add = (employeeId: string, amount: number) => slip(one, run.id, employeeId, forMonth,
        id === HALF ? [ptLine(place, amount, 108_000)] : forMonth === 11 ? [takenFrom('INCOME_TAX', 'Income tax', amount)] : [], forMonth === 12 ? { welfareEmployee: 20, welfareEmployer: 40 } : {});
      await add(asha, seen);
      const { id: hiddenSlip } = await add(bala, hiddenPart);
      await dues.pay(hr, id, challan({ amount: String(whole) }));
      expect(await dueOf(hr, id)).toMatchObject({ amount: `${whole}.00`, paid: `${whole}.00` });

      await hide(one, bala);
      const told = async () => JSON.stringify([await dues.list(hr), await historyOf(hr, 'PAY_DUE_')]);
      const numbers = new RegExp(`"(${whole}|${hiddenPart === seen ? whole : hiddenPart})\\.00"`);
      expect(await dueOf(hr, id)).toMatchObject({ amount: `${seen}.00`, inOwnersRun: 1, paid: null, state: null, payments: null });
      expect(await told()).not.toMatch(numbers);
      expect(await dueOf(owner, id)).toMatchObject({ amount: `${whole}.00`, paid: `${whole}.00`, state: 'PAID' });
      await expect(dues.pay(hr, id, challan({ amount: '1' }))).rejects.toMatchObject({ response: { code: 'OWNER_ONLY' } });

      // Sent back, and approved again without the hidden person.
      await prisma.payslip.delete({ where: { id: hiddenSlip } });
      expect(await dueOf(hr, id)).toMatchObject({ amount: `${seen}.00`, inOwnersRun: 0, paid: null, payments: null });
      expect(await told()).not.toMatch(numbers);
      // One challan of the Owner's for everybody, in place of the first one.
      await prisma.hrDuePayment.deleteMany({ where: { companyId } });
      expect((await dueOf(owner, id))?.asksWhose).toBe(true);
      await dues.pay(owner, id, challan({ amount: String(whole), holdsHidden: true }));
      expect(await dueOf(hr, id)).toMatchObject({ amount: `${seen}.00`, paid: null, payments: null });
      expect(await told()).not.toMatch(numbers);
    });

    it('that only somebody hidden has are not there for others', async () => {
      const one = await company();
      const { run, person, owner, hr } = one;
      const bala = await person('BALA');
      await slip(one, run.id, await person('ASHA'), 11, []);
      await slip(one, run.id, bala, 11, [ptLine(await placeOf(one, 'Madurai', 'TOWN'), 690, 57_000), takenFrom('INCOME_TAX', 'Income tax', 700)]);
      await hide(one, bala);
      expect([(await dueOf(owner, HALF))?.amount, (await dueOf(owner, 'INCOME-2026-12'))?.amount]).toEqual(['690.00', '700.00']);
      expect((await dues.list(hr)).map(({ id }) => id)).toEqual([PF, 'ESI-2026-11']);
      await expect(dues.pay(hr, HALF, challan())).rejects.toMatchObject({ status: 404 });
      await expect(lists.make(hr, HALF, { format: 'csv' })).rejects.toMatchObject({ status: 404 });
    });

    it('go out as a list of each, without whoever is hidden, and each time is written down', async () => {
      const one = await company();
      const { companyId, run, runOf, person, owner, hr } = one;
      const place = await placeOf(one, 'Madurai', 'TOWN');
      const people = [await person('ASHA'), await person('BALA'), await person('CHITRA'), await person('DEVI'), await person('ESHA')];
      const [asha, bala, chitra, devi, esha] = people;
      await prisma.$transaction((tx) => saveSecret(tx, { companyId, employeeId: asha }, 'PAN', 'ABCDE1234F'));
      await prisma.employee.update({ where: { id: esha }, data: { employmentType: 'PART_TIME' } });
      await slip(one, run.id, asha, 11, [ptLine(place, 1_250, 108_000), takenFrom('INCOME_TAX', 'Income tax', 1_000)]);
      await slip(one, run.id, bala, 11, [ptLine(place, 690, 57_000)]);
      const december = await runOf({ periodMonth: 12 });
      for (const id of [asha, bala, chitra]) await slip(one, december.id, id, 12, [], { welfareEmployee: 20, welfareEmployer: 40 });
      await slip(one, december.id, devi, 12, [], { welfareEmployer: 40 });
      await hide(one, bala);
      audit.logRequired.mockClear();

      const make = (...asked: Parameters<typeof lists.make>) => {
        later();
        return lists.make(...asked);
      };
      await expect(make(hr, HALF, { format: 'xlsx' })).rejects.toMatchObject({ response: { details: { field: 'placeId' } } });
      const ofPlace = await make(hr, HALF, { format: 'xlsx', placeId: place.id });
      expect(ofPlace.name).toBe('professional-tax-madurai-2026-10.xlsx');
      const note = expect.stringMatching(/^1 person is in the Owner's run and not in this list/);
      expect(rowsOf(ofPlace).slice(1).map((row) => [row[0], row.at(-1)])).toEqual([['ASHA', 1_250], [note, '']]);
      expect(rowsOf(await make(hr, 'INCOME-2026-12', { format: 'xlsx' }))[1]).toEqual(['ASHA', expect.any(String), 'ABCDE1234F', 'November 2026', 18_000, 1_000]);
      const counts = (rows: (string | number)[][]) => rows.slice(1, 5).map(([, count]) => count);
      // Five on 31 December: ESHA works part-time, and DEVI got no pay to take it from. HR's list is without BALA.
      const ofHr = rowsOf(await make(hr, 'WELFARE-2026-12', { format: 'xlsx' }));
      expect([counts(ofHr), ofHr[5].slice(0, 1), ofHr[5][3]]).toEqual([[4, 1, 1, 2], ['Left out: ESHA'], 'Part-time']);
      expect(counts(rowsOf(await make(owner, 'WELFARE-2026-12', { format: 'xlsx' })))).toEqual([5, 1, 1, 3]);
      await expect(make(hr, PF, { format: 'csv' })).rejects.toMatchObject({ status: 404 });

      expect((await historyOf(hr, 'PAY_DUE_LIST')).map(([, { due, place: office }]) => [due, office])).toEqual([['PROFESSIONAL_TAX', 'Madurai'], ['INCOME_TAX', undefined], ['WELFARE_FUND', undefined]]);
      expect([(await historyOf(owner, 'PAY_DUE_LIST')).length, audit.logRequired.mock.calls.length]).toEqual([4, 3]);
    });
  });

  it('another company reads and writes nothing of them', async () => {
    const [here, there] = [await company(), await company()];
    await here.slipIn(here.run.id, await here.person('ASHA'));
    await dues.pay(here.hr, PF, challan());
    await dues.move(here.hr, PF, { dueOn: '2026-12-31', reason: 'More time', version: 0 });
    await files.make(here.hr, PF, { what: 'MONTH' });
    const of = { companyId: here.companyId };
    await TenantContext.run({ companyId: there.companyId, inRLSTx: false, systemAccess: false }, async () => {
      expect([await prisma.hrDue.count({ where: of }), await prisma.hrDuePayment.count({ where: of }), await prisma.hrDueFile.count({ where: of })]).toEqual([0, 0, 0]);
      await expect(prisma.hrDue.create({ data: { ...of, kind: 'ESI', period: parseDay('2026-11-01'), dueOn: null, reason: 'x', version: 1, changedById: randomUUID(), changedAt: new Date() } })).rejects.toThrow();
    });
    expect((await dues.list(there.hr)).every(({ payments, files: made }) => !payments?.length && !made.length)).toBe(true);
  });
});
