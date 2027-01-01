import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;

/**
 * Employees and payroll on a real database: what the unit specs cannot show, above all that totals are added up inside
 * the transaction that writes the payslips, and that a refused step changes nothing.
 */
describe('HR and payroll (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ctx: WorkflowContext;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ctx = await seedWorkflowMasterData(app);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  async function call(method: 'get' | 'post' | 'patch' | 'delete', path: string, status: number, body?: Json, as = ctx) {
    const request = authed(app, as.token)[method](`/api/v1${path}`);
    const res = await (body ? request.send(body) : request);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? unwrap<any>(res.body) : (res.body.error as { code: string; message: string; details?: any });
  }

  let sequence = 0;
  const hire = (over: Json = {}, as = ctx) =>
    call('post', '/employees', 201, { name: `Person ${(sequence += 1)}`, employeeCode: `E-${String(sequence).padStart(3, '0')}`, ...over }, as);
  const component = (over: Json = {}) => call('post', '/payroll/components', 201, { code: `C${(sequence += 1)}`, name: `Part ${sequence}`, ...over });
  const setPay = (employeeId: string, componentId: string, amount: number, effectiveFrom?: string) =>
    call('post', `/payroll/employees/${employeeId}/structure`, 201, { componentId, amount, effectiveFrom });
  const payLines = async (employeeId: string) =>
    ((await call('get', `/payroll/employees/${employeeId}/structure`, 200)) as Json[]).filter((line) => line.state !== 'ENDED').map((line) => ({
      amount: Number(line.amount), from: line.effectiveFrom.slice(0, 10), to: line.effectiveTo?.slice(0, 10) ?? null, state: line.state,
    }));

  /** The day `days` from today, in the company's calendar. */
  const day = (days: number) => new Date(Date.parse(todayDateString()) + days * 86_400_000).toISOString().slice(0, 10);

  describe('employees', () => {
    it('an update that does not send the manager or the login keeps both; null clears them', async () => {
      if (!E2E_DB_ENABLED) return;
      const manager = await hire();
      const person = await hire({ reportsToId: manager.id, userId: ctx.user.id });
      await call('patch', `/employees/${person.id}`, 200, { designation: 'Lead' });
      expect(await call('get', `/employees/${person.id}`, 200)).toMatchObject({ designation: 'Lead', reportsToId: manager.id, userId: ctx.user.id });
      await call('patch', `/employees/${person.id}`, 200, { reportsToId: null, userId: null });
      expect(await call('get', `/employees/${person.id}`, 200)).toMatchObject({ reportsToId: null, userId: null });
    });

    it('allows the same name and says who has it; a number stays unique and can be changed', async () => {
      if (!E2E_DB_ENABLED) return;
      const first = await hire({ name: 'Asha Rao' });
      expect(first.sameNameAs).toEqual([]);
      const second = await hire({ name: 'ASHA RAO' });
      expect(second.sameNameAs).toEqual([{ id: first.id, name: 'Asha Rao', employeeCode: first.employeeCode, isActive: true }]);

      const renamed = await call('patch', `/employees/${second.id}`, 200, { name: 'Asha K Rao', employeeCode: second.employeeCode });
      expect(renamed).toMatchObject({ name: 'Asha K Rao', sameNameAs: [] });
      expect(await call('patch', `/employees/${second.id}`, 409, { employeeCode: first.employeeCode })).toMatchObject({ code: 'DUPLICATE_RECORD' });
      const code = `N-${second.employeeCode}`;
      await call('patch', `/employees/${second.id}`, 200, { employeeCode: code });
      expect(await call('get', `/employees/${second.id}`, 200)).toMatchObject({ employeeCode: code });
    });

    it('lists by name, and pages through people with the same name without missing one', async () => {
      if (!E2E_DB_ENABLED) return;
      const people = [await hire({ name: 'Paging B' }), await hire({ name: 'Paging A' }), await hire({ name: 'Paging B' }), await hire({ name: 'Paging B' })];
      const seen: Json[] = [];
      let cursor = '';
      do {
        const res = await authed(app, ctx.token).get(`/api/v1/employees?search=Paging&take=1${cursor && `&cursor=${cursor}`}`);
        seen.push(...res.body.data);
        cursor = res.body.meta.nextCursor;
      } while (cursor && seen.length < 10);
      expect(seen.map((row) => row.name)).toEqual(['Paging A', 'Paging B', 'Paging B', 'Paging B']);
      expect(new Set(seen.map((row) => row.id))).toEqual(new Set(people.map((row) => row.id)));
    });

    it('one login can be an employee in two companies, but only once in each', async () => {
      if (!E2E_DB_ENABLED) return;
      const other = await seedWorkflowMasterData(app);
      const { roleId } = await prisma.user.findUniqueOrThrow({ where: { id: ctx.user.id }, select: { roleId: true } });
      await prisma.companyMembership.create({ data: { userId: ctx.user.id, companyId: other.companyId, roleId } });

      const here = await hire({ userId: ctx.user.id });
      const there = await hire({ userId: ctx.user.id }, other);
      expect([here.userId, there.userId]).toEqual([ctx.user.id, ctx.user.id]);
      const refused = await call('post', '/employees', 400, { name: 'Second record', employeeCode: 'TWICE', userId: ctx.user.id });
      expect(refused.message).toContain('already linked to');
    });
  });

  describe('the last working day', () => {
    it('takes real dates only, the last day not before the joining date', async () => {
      if (!E2E_DB_ENABLED) return;
      const { id } = await hire({ joiningDate: '2026-06-01' });
      for (const dates of [{ exitDate: '2026-11-10T00:00:00+05:30' }, { exitDate: '0020-12-12' }, { joiningDate: '1899-12-31' }, { dateOfBirth: '2026-02-30' }]) {
        await call('patch', `/employees/${id}`, 400, dates);
      }
      expect((await call('patch', `/employees/${id}`, 400, { exitDate: '2026-05-31' })).message).toBe('exitDate must not be before the joining date');
      await call('patch', `/employees/${id}`, 200, { exitDate: '2026-06-01' });
      const refused = { name: 'Backwards', employeeCode: 'BACK', joiningDate: '2026-06-01', exitDate: '2026-05-31', status: 'EXITED' };
      expect((await call('post', '/employees', 400, refused)).message).toContain('exitDate');
    });

    it('must be cleared or moved when someone works again', async () => {
      if (!E2E_DB_ENABLED) return;
      const { id } = await hire({ status: 'EXITED', exitDate: day(-40) });
      await call('patch', `/employees/${id}`, 200, { isActive: false });
      await call('patch', `/employees/${id}`, 200, { isActive: true });
      const refused = { code: 'LAST_DAY_IN_PAST', message: 'The last working day is in the past. Clear it or choose a later one.' };
      expect(await call('patch', `/employees/${id}`, 409, { status: 'ACTIVE' })).toMatchObject(refused);
      expect(await call('post', '/employees', 409, { name: 'Gone', employeeCode: 'GONE', exitDate: day(-1) })).toMatchObject(refused);
      expect(await call('patch', `/employees/${id}`, 200, { status: 'ACTIVE', exitDate: null })).toMatchObject({ status: 'ACTIVE', exitDate: null });
    });
  });

  describe('pay lines', () => {
    it('corrects a mistake with the same start date', async () => {
      if (!E2E_DB_ENABLED) return;
      const [{ id }, basic] = [await hire(), await component()];
      await setPay(id, basic.id, 20_000, '2026-10-01');
      await setPay(id, basic.id, 22_000, '2026-10-01');
      await setPay(id, basic.id, 23_000, '2026-10-01');
      expect(await payLines(id)).toEqual([{ amount: 23_000, from: '2026-10-01', to: null, state: 'CURRENT' }]);
    });

    it('a back-dated change takes over from its own start date', async () => {
      if (!E2E_DB_ENABLED) return;
      const [{ id }, basic] = [await hire(), await component()];
      await setPay(id, basic.id, 18_000, day(-300));
      await setPay(id, basic.id, 20_000, day(-5));
      await setPay(id, basic.id, 22_000, day(-20));
      expect(await payLines(id)).toEqual([{ amount: 22_000, from: day(-20), to: null, state: 'CURRENT' }]);
      const stored = await prisma.employeeSalaryStructureLine.findMany({ where: { employeeId: id }, orderBy: { effectiveFrom: 'asc' } });
      expect(stored.map((line) => [Number(line.amount), line.effectiveTo?.toISOString().slice(0, 10) ?? null, line.endReason])).toEqual([
        [18_000, day(-21), 'REPLACED'],
        [22_000, null, null],
        [20_000, null, 'CORRECTED'],
      ]);
    });

    it("a future raise keeps today's pay, and a change today keeps the planned raise", async () => {
      if (!E2E_DB_ENABLED) return;
      const [{ id }, basic] = [await hire(), await component()];
      await setPay(id, basic.id, 18_000, day(-100));
      const raise = await setPay(id, basic.id, 21_000, day(30));
      expect(raise).toMatchObject({ state: 'UPCOMING', effectiveTo: null });
      expect(await payLines(id)).toEqual([
        { amount: 18_000, from: day(-100), to: day(29), state: 'CURRENT' },
        { amount: 21_000, from: day(30), to: null, state: 'UPCOMING' },
      ]);
      await setPay(id, basic.id, 19_000); // from today
      expect(await payLines(id)).toEqual([
        { amount: 19_000, from: day(0), to: day(29), state: 'CURRENT' },
        { amount: 21_000, from: day(30), to: null, state: 'UPCOMING' },
      ]);
    });

    it('removing needs a last day; a day before the start means it was never paid', async () => {
      if (!E2E_DB_ENABLED) return;
      const [{ id }, basic, extra] = [await hire(), await component(), await component()];
      const line = await setPay(id, basic.id, 18_000, day(-10));
      const mistake = await setPay(id, extra.id, 500, day(-10));
      await call('delete', `/payroll/structure/${line.id}`, 400);
      await call('delete', `/payroll/structure/${line.id}?lastDay=2026-02-30`, 400);
      await call('delete', `/payroll/structure/${line.id}?lastDay=${day(5)}`, 200);
      await call('delete', `/payroll/structure/${line.id}?lastDay=${day(6)}`, 400);
      expect(await call('delete', `/payroll/structure/${mistake.id}?lastDay=${day(-11)}`, 200)).toMatchObject({ endReason: 'CORRECTED' });
      expect(await payLines(id)).toEqual([{ amount: 18_000, from: day(-10), to: day(5), state: 'CURRENT' }]);
    });

    it('taking out a planned raise gives the old amount its days back', async () => {
      if (!E2E_DB_ENABLED) return;
      const [person, part] = [await hire(), await component()];
      await setPay(person.id, part.id, 20000, day(-40));
      const raise = await setPay(person.id, part.id, 25000, day(10));
      await call('delete', `/payroll/structure/${raise.id}?lastDay=${day(9)}`, 200);
      expect(await payLines(person.id)).toEqual([{ amount: 20000, from: day(-40), to: null, state: 'CURRENT' }]);
    });

    it('taking out a mistake brings back every line it took the place of', async () => {
      if (!E2E_DB_ENABLED) return;
      const [{ id }, basic] = [await hire(), await component()];
      const takeOut = (line: Json) => call('delete', `/payroll/structure/${line.id}?lastDay=${day(-1000)}`, 200);
      await setPay(id, basic.id, 18_000, day(-300));
      await setPay(id, basic.id, 20_000, day(-80));
      const before = await payLines(id);
      // The same start date, and one before both of them.
      expect(await takeOut(await setPay(id, basic.id, 200_000, day(-80)))).toMatchObject({ endReason: 'CORRECTED', effectiveTo: null });
      expect(await payLines(id)).toEqual(before);
      await takeOut(await setPay(id, basic.id, 25_000, day(-400)));
      expect(await payLines(id)).toEqual([{ amount: 20_000, from: day(-80), to: null, state: 'CURRENT' }]);
      const stored = await prisma.employeeSalaryStructureLine.findFirstOrThrow({ where: { employeeId: id, amount: 18_000 } });
      expect(stored).toMatchObject({ endReason: 'REPLACED', effectiveTo: new Date(day(-81)), voidedAt: null });
    });

    it('a last day typed by HR survives a mistake that is taken out', async () => {
      if (!E2E_DB_ENABLED) return;
      const [{ id }, allowance, basic] = [await hire(), await component(), await component()];
      const line = await setPay(id, allowance.id, 1_000, day(-100));
      await call('delete', `/payroll/structure/${line.id}?lastDay=${day(30)}`, 200);
      const mistake = await setPay(id, allowance.id, 1_500, day(5));
      await call('delete', `/payroll/structure/${mistake.id}?lastDay=${day(4)}`, 200);
      expect(await payLines(id)).toEqual([{ amount: 1_000, from: day(-100), to: day(30), state: 'CURRENT' }]);

      // Ending a line on the day it ends anyway, because of a planned raise, is a last day of its own.
      const old = await setPay(id, basic.id, 18_000, day(-100));
      const raise = await setPay(id, basic.id, 20_000, day(10));
      expect(await call('delete', `/payroll/structure/${old.id}?lastDay=${day(9)}`, 200)).toMatchObject({ endReason: 'REMOVED' });
      await call('delete', `/payroll/structure/${raise.id}?lastDay=${day(9)}`, 200);
      expect(await payLines(id)).toContainEqual({ amount: 18_000, from: day(-100), to: day(9), state: 'CURRENT' });
    });

    it('two changes at the same moment leave one line in use', async () => {
      if (!E2E_DB_ENABLED) return;
      const [{ id }, basic] = [await hire(), await component()];
      await Promise.all([setPay(id, basic.id, 1_000, day(-10)), setPay(id, basic.id, 2_000, day(-10)), setPay(id, basic.id, 3_000, day(-5))]);
      const stored = await prisma.employeeSalaryStructureLine.findMany({ where: { employeeId: id, endReason: null } });
      expect(stored).toHaveLength(1);
    });

    it('refuses a start or last day with a short year', async () => {
      if (!E2E_DB_ENABLED) return;
      const [{ id }, basic] = [await hire(), await component()];
      const line = await setPay(id, basic.id, 18_000, day(-10));
      const refused = await call('post', `/payroll/employees/${id}/structure`, 400, { componentId: basic.id, amount: 1, effectiveFrom: '0020-12-12' });
      expect(refused.message).toContain('effectiveFrom must be a real date');
      await call('patch', `/payroll/components/${basic.id}`, 400, { isActive: false, lastDay: '0020-12-31' });
      // Taking a line out needs no such floor: the day before its start says it was a mistake.
      await call('delete', `/payroll/structure/${line.id}?lastDay=0020-12-31`, 200);
      expect(await payLines(id)).toEqual([]);
    });

    it('a component in use is switched off only with a last day', async () => {
      if (!E2E_DB_ENABLED) return;
      const [one, two, hra] = [await hire(), await hire(), await component()];
      await setPay(one.id, hra.id, 500, day(-10));
      await setPay(two.id, hra.id, 500, day(40));
      const refused = await call('patch', `/payroll/components/${hra.id}`, 409, { isActive: false });
      expect(refused).toMatchObject({ code: 'COMPONENT_IN_USE', details: { employeeCount: 2 } });
      expect(await payLines(one.id)).toHaveLength(1);

      // One of the two starts later: that takes a yes, and until then nothing changes.
      const later = await call('patch', `/payroll/components/${hra.id}`, 409, { isActive: false, lastDay: day(3) });
      expect(later).toMatchObject({ code: 'LATER_PAY_LINES', details: { employeeCount: 1 } });
      expect(await payLines(two.id)).toHaveLength(1);
      await call('patch', `/payroll/components/${hra.id}`, 200, { isActive: false, lastDay: day(3), confirmLaterLines: true });
      expect(await payLines(one.id)).toEqual([{ amount: 500, from: day(-10), to: day(3), state: 'CURRENT' }]);
      expect(await payLines(two.id)).toEqual([]);
      await call('post', `/payroll/employees/${one.id}/structure`, 400, { componentId: hra.id, amount: 1 });
      await call('patch', `/payroll/components/${hra.id}`, 200, { isActive: true });
      expect(await payLines(two.id)).toEqual([]);
    });

    it('the same when nobody was paid it any more, so no last day was asked for', async () => {
      if (!E2E_DB_ENABLED) return;
      const [{ id }, hra] = [await hire(), await component()];
      await setPay(id, hra.id, 1_000, day(-40));
      const later = await setPay(id, hra.id, 1_500, day(-20));
      await call('delete', `/payroll/structure/${later.id}?lastDay=${day(-5)}`, 200);
      // The page still shows that it was paid, and until when.
      expect(await call('get', `/payroll/employees/${id}/structure`, 200)).toMatchObject([{ amount: '1500', state: 'ENDED', payType: 'MONTHLY' }]);
      await call('patch', `/payroll/components/${hra.id}`, 200, { isActive: false });
      await call('delete', `/payroll/structure/${later.id}?lastDay=${day(-21)}`, 200);
      expect(await payLines(id)).toEqual([{ amount: 1_000, from: day(-40), to: day(0), state: 'CURRENT' }]);
    });

    it('a mistake taken out after its component was switched off brings nothing back without an end', async () => {
      if (!E2E_DB_ENABLED) return;
      const [{ id }, hra] = [await hire(), await component()];
      await setPay(id, hra.id, 500, day(-10));
      const mistake = await setPay(id, hra.id, 5_000, day(-10));
      await call('patch', `/payroll/components/${hra.id}`, 200, { isActive: false, lastDay: day(3) });
      await call('delete', `/payroll/structure/${mistake.id}?lastDay=${day(-11)}`, 200);
      expect(await payLines(id)).toEqual([{ amount: 500, from: day(-10), to: day(3), state: 'CURRENT' }]);
    });
  });

  /** Runs `work` as a new company of its own, so other people are not in its run. */
  async function inNewCompany(work: (hr: WorkflowContext) => Promise<void>) {
    const main = ctx;
    ctx = await seedWorkflowMasterData(app);
    try {
      await work(ctx);
    } finally {
      ctx = main;
    }
  }

  it('names who is left out and who has days without pay, and keeps the list from review on', async () => {
    if (!E2E_DB_ENABLED) return;
    await inNewCompany(async () => {
      const basic = await component({ code: 'BASIC', name: 'Basic pay' });
      const pf = await component({ code: 'PF', name: 'Provident fund', type: 'DEDUCTION' });
      const [late, onlyPf, wasHourly, again] = [await hire(), await hire(), await hire({ payType: 'HOURLY' }), await hire({ status: 'EXITED', exitDate: '2026-10-31' })];
      const lateLine = await setPay(late.id, basic.id, 18_000, '2026-11-21');
      await setPay(onlyPf.id, pf.id, 600, '2026-01-01');
      await setPay(wasHourly.id, basic.id, 120, '2026-01-01');
      await call('patch', `/employees/${wasHourly.id}`, 200, { payType: 'MONTHLY' });
      await setPay(wasHourly.id, basic.id, 20_000, '2026-11-16');
      await setPay(again.id, basic.id, 18_000, '2026-01-01');
      // As the release before let people save it: at work, with the old last day still there.
      await prisma.employee.update({ where: { id: again.id }, data: { status: 'ACTIVE' } });

      const listed = (person: Json, reason: string) => ({ employeeId: person.id, name: person.name, employeeCode: person.employeeCode, reason });
      const notCalculated = [listed(onlyPf, 'NO_PAY_LINES'), listed(wasHourly, 'HOURLY'), listed(again, 'LAST_DAY_IN_PAST')];
      const payGaps = [{ employeeId: late.id, name: late.name, employeeCode: late.employeeCode, unpaidDays: 20 }];
      const { id: runId } = await call('post', '/payroll/runs', 201, { periodYear: 2026, periodMonth: 11 });
      const run = `/payroll/runs/${runId}`;
      const open = () => call('get', run, 200);
      expect(await open()).toMatchObject({ notCalculated, payGaps, outOfDate: false });
      expect(await call('post', `${run}/generate`, 201)).toMatchObject({ created: 1, netTotal: '6000.00', notCalculated, payGaps });
      expect(await open()).toMatchObject({ notCalculated, payGaps, outOfDate: false });

      // A change of pay makes the draft out of date, and back again.
      const raise = await setPay(late.id, basic.id, 24_000, '2026-11-21');
      expect(await open()).toMatchObject({ outOfDate: true });
      await call('delete', `/payroll/structure/${raise.id}?lastDay=2026-11-20`, 200);
      expect(await open()).toMatchObject({ outOfDate: false });

      // Every person has to be named: a yes for an older list is not enough.
      const [shown, all] = [[onlyPf.id, again.id], notCalculated.map((person) => person.employeeId)];
      expect(await call('post', `${run}/review`, 409, { confirmedEmployeeIds: shown })).toMatchObject({ code: 'STAFF_NOT_CALCULATED', details: { notCalculated } });
      await call('post', `${run}/review`, 400, { confirmedEmployeeIds: ['everybody'] });
      await call('post', `${run}/review`, 201, { confirmedEmployeeIds: all });

      // Pay set during the review does not hide who the payslips leave out; the run says it is out of date.
      expect(await open()).toMatchObject({ status: 'REVIEW', notCalculated, outOfDate: false });
      await setPay(onlyPf.id, basic.id, 9_000, '2026-01-01');
      expect(await open()).toMatchObject({ notCalculated, outOfDate: true });
      // So a yes has to say that the person knows it. A page that cannot say it gets a sentence with the way back to draft.
      expect(await open()).toMatchObject({ asksOutOfDate: true });
      expect(await call('post', `${run}/approve`, 409, { expectedNetTotal: '6000.00' })).toMatchObject({ code: 'CHANGED_SINCE_REVIEW', message: expect.stringContaining('send the run back to draft and build the payslips again') });
      for (const said of ['yes', 'false', 1]) {
        await call('post', `${run}/approve`, 400, { expectedNetTotal: '6000.00', knowsOutOfDate: said });
        await call('post', `${run}/approve`, 400, { expectedNetTotal: '6000.00', knowsBooks: said });
      }
      await call('post', `${run}/approve`, 409, { expectedNetTotal: '6000.00', knowsOutOfDate: false });
      await call('post', `${run}/approve`, 201, { expectedNetTotal: '6000.00', knowsOutOfDate: true });
      expect(await open()).toMatchObject({ status: 'APPROVED', notCalculated, payGaps: [], outOfDate: false });

      // Draft again: the list is live.
      await call('post', `${run}/return`, 201, { reason: 'Somebody has pay now' });
      expect(await open()).toMatchObject({ notCalculated: notCalculated.slice(1), outOfDate: true });
      expect((await prisma.payrollRun.findUniqueOrThrow({ where: { id: runId } })).notCalculated).toBeNull();
      await call('delete', `/payroll/structure/${lateLine.id}?lastDay=2026-11-21`, 200);
      expect(await call('post', `${run}/generate`, 201)).toMatchObject({ created: 2, payGaps: [{ ...payGaps[0], unpaidDays: 29 }] });
    });
  });

  it('treats a payslip line without a component as typed, even when nothing marks it', async () => {
    if (!E2E_DB_ENABLED) return;
    await inNewCompany(async () => {
      const [person, basic] = [await hire(), await component()];
      await setPay(person.id, basic.id, 10_000, '2026-01-01');
      const { id: runId } = await call('post', '/payroll/runs', 201, { periodYear: 2026, periodMonth: 11 });
      const run = `/payroll/runs/${runId}`;
      await call('post', `${run}/generate`, 201);
      const [slip] = (await call('get', run, 200)).payslips;
      // As the release before this one stored it.
      const typed = await prisma.payslipLine.create({ data: { payslipId: slip.id, name: 'Bonus', type: 'EARNING', amount: 500 } });
      expect(await call('post', `${run}/generate`, 201)).toMatchObject({ netTotal: '10500.00' });
      const opened = await call('get', run, 200);
      expect(opened.outOfDate).toBe(false);
      expect(opened.payslips[0].lines.find((line: Json) => line.id === typed.id)).toMatchObject({ isManual: true });
      await call('delete', `/payroll/payslips/lines/${typed.id}`, 200);
    });
  });

  it('a run from first Generate to paid', async () => {
    if (!E2E_DB_ENABLED) return;
    await inNewCompany(async (hr) => {
      const basic = await component({ code: 'BASIC', name: 'Basic pay' });
      const pf = await component({ code: 'PF', name: 'Provident fund', type: 'DEDUCTION' });
      const [full, joiner, raised, leaver, hourly, unpaid, left] = [
        await hire(),
        await hire({ joiningDate: '2026-11-18' }),
        await hire(),
        await hire({ status: 'EXITED', exitDate: '2026-11-10' }),
        await hire({ payType: 'HOURLY' }),
        await hire(),
        await hire({ status: 'EXITED' }),
      ];
      // As a release before let people save it: exited, without a last working day.
      await prisma.employee.update({ where: { id: left.id }, data: { exitDate: null } });
      for (const person of [full, joiner, raised, leaver, hourly, left]) await setPay(person.id, basic.id, 18_000, '2026-01-01');
      await setPay(raised.id, basic.id, 21_000, '2026-11-16');
      await setPay(full.id, pf.id, 600, '2026-01-01');
      const notCalculated = [
        { employeeId: hourly.id, name: hourly.name, employeeCode: hourly.employeeCode, reason: 'HOURLY' },
        { employeeId: unpaid.id, name: unpaid.name, employeeCode: unpaid.employeeCode, reason: 'NO_PAY_LINES' },
        { employeeId: left.id, name: left.name, employeeCode: left.employeeCode, reason: 'LEFT_WITHOUT_LAST_DAY' },
      ];

      const confirmed = { confirmedEmployeeIds: notCalculated.map((person) => person.employeeId) };

      const { id: runId } = await call('post', '/payroll/runs', 201, { periodYear: 2026, periodMonth: 11 });
      const run = `/payroll/runs/${runId}`;
      const stored = async () => {
        const row = await prisma.payrollRun.findUniqueOrThrow({ where: { id: runId } });
        return { status: row.status, count: row.employeeCount, gross: row.grossTotal.toFixed(2), deductions: row.deductionsTotal.toFixed(2), net: row.netTotal.toFixed(2) };
      };
      const payslipOf = async (employeeId: string) => ((await call('get', run, 200)).payslips as Json[]).find((p) => p.employeeId === employeeId)!;

      // The first Generate already stores the right totals: 18,000 + 7,800 + 19,500 + 6,000 - 600.
      const first = await call('post', `${run}/generate`, 201);
      expect(first).toEqual({ created: 4, removed: [], notCalculated, payGaps: [], ownerOnlyCount: 0, grossTotal: '51300.00', deductionsTotal: '600.00', netTotal: '50700.00', employeeCount: 4 });
      expect(await stored()).toEqual({ status: 'DRAFT', count: 4, gross: '51300.00', deductions: '600.00', net: '50700.00' });
      expect((await call('get', run, 200)).notCalculated).toEqual(notCalculated);
      expect(Number((await payslipOf(joiner.id)).net)).toBe(7_800);
      expect(Number((await payslipOf(raised.id)).net)).toBe(19_500);

      // A typed line counts at once and survives Generate; a calculated one cannot be removed.
      const slip = await payslipOf(full.id);
      await call('post', `/payroll/payslips/${slip.id}/lines`, 400, { amount: 100 });
      await call('post', `/payroll/payslips/${slip.id}/lines`, 400, { name: 'Advance', type: 'BONUS', amount: 100 });
      const advance = await call('post', `/payroll/payslips/${slip.id}/lines`, 201, { name: 'Advance', amount: 1_000 });
      const typedForLeaver = await payslipOf(leaver.id);
      await call('post', `/payroll/payslips/${typedForLeaver.id}/lines`, 201, { name: 'Gift', type: 'EARNING', amount: 50 });
      expect(await stored()).toMatchObject({ net: '49750.00' });
      expect(await call('post', `${run}/generate`, 201)).toMatchObject({ created: 4, netTotal: '49750.00' });
      const again = await payslipOf(full.id);
      expect(again.id).toBe(slip.id);
      expect(Number(again.net)).toBe(16_400);
      expect((again.lines as Json[]).map((l) => [l.name, l.isManual]).sort()).toEqual([['Advance', true], ['Basic pay', false], ['Provident fund', false]]);
      await call('delete', `/payroll/payslips/lines/${again.lines.find((l: Json) => !l.isManual).id}`, 400);

      // The leaver turns out to have left the month before: the payslip goes, and the answer says so.
      await call('patch', `/employees/${leaver.id}`, 200, { exitDate: '2026-10-31' });
      expect(await call('post', `${run}/generate`, 201)).toMatchObject({
        created: 3, employeeCount: 3, netTotal: '43700.00',
        removed: [{ employeeId: leaver.id, name: leaver.name, employeeCode: leaver.employeeCode, manualLines: 1 }],
      });
      expect(await payslipOf(leaver.id)).toBeUndefined();

      // Review needs a yes for the people left out, and freezes the numbers.
      expect(await call('post', `${run}/review`, 409)).toMatchObject({ code: 'STAFF_NOT_CALCULATED', details: { notCalculated } });
      expect(await call('post', `${run}/approve`, 409, { expectedNetTotal: '43700.00' })).toMatchObject({ code: 'RUN_STATUS_CHANGED' });
      await call('post', `${run}/review`, 201, confirmed);
      await call('post', `${run}/generate`, 409);
      await call('post', `/payroll/payslips/${slip.id}/lines`, 409, { name: 'Late', amount: 1 });
      await call('delete', `/payroll/payslips/lines/${advance.id}`, 409);
      expect(await stored()).toMatchObject({ status: 'REVIEW', net: '43700.00' });

      // Back to draft with a reason, and on again.
      await call('post', `${run}/return`, 400, { reason: ' x ' });
      await call('post', `${run}/return`, 201, { reason: 'Advance is wrong' });
      const returned = await call('get', run, 200);
      expect(returned).toMatchObject({ status: 'DRAFT', returnReason: 'Advance is wrong', reviewedById: null, reviewedAt: null });
      expect(returned.returnedAt).toBeTruthy();
      await call('delete', `/payroll/payslips/lines/${advance.id}`, 200);
      expect(await stored()).toMatchObject({ net: '44700.00' });
      await call('post', `${run}/review`, 201, confirmed);

      // Approve refuses a total that is not the one shown, and one that no longer matches the payslips.
      const shown = { expectedNetTotal: '44700.00' };
      await call('post', `${run}/approve`, 400, { expectedNetTotal: 'lots' });
      expect(await call('post', `${run}/approve`, 409, { expectedNetTotal: '43700.00' })).toMatchObject({ code: 'RUN_TOTAL_CHANGED', details: { netTotal: '44700.00' } });
      const tampered = await prisma.payslipLine.create({ data: { payslipId: slip.id, name: 'Behind the back', type: 'EARNING', amount: 5 } });
      expect(await call('post', `${run}/approve`, 409, shown)).toMatchObject({ code: 'RUN_TOTAL_CHANGED' });
      await prisma.payslipLine.delete({ where: { id: tampered.id } });

      // Two approvers at once: one signs, the other is told.
      const both = await Promise.all([1, 2].map(() => authed(app, ctx.token).post(`/api/v1${run}/approve`).send(shown)));
      expect(both.map((res) => res.status).sort()).toEqual([201, 409]);
      expect((await call('get', run, 200)).notCalculated).toEqual(notCalculated);

      // An approved run that is not paid can still go back.
      await call('post', `${run}/return`, 201, { reason: 'One more look' });
      expect(await call('get', run, 200)).toMatchObject({ status: 'DRAFT', approvedById: null, approvedAt: null });

      // Someone hired after the payslips were built is not missed: review asks to build them again.
      const late = await hire();
      await setPay(late.id, basic.id, 10_000, '2026-01-01');
      expect(await call('post', `${run}/review`, 409, confirmed)).toMatchObject({ code: 'RUN_OUT_OF_DATE' });
      await call('patch', `/employees/${late.id}`, 200, { joiningDate: '2026-12-01' });
      // A payslip carries the name of the component, so a corrected name needs a new build too.
      await call('patch', `/payroll/components/${basic.id}`, 200, { name: 'Basic salary' });
      expect(await call('post', `${run}/review`, 409, confirmed)).toMatchObject({ code: 'RUN_OUT_OF_DATE' });
      await call('patch', `/payroll/components/${basic.id}`, 200, { name: basic.name });
      await call('post', `${run}/review`, 201, confirmed);
      await call('post', `${run}/approve`, 201, shown);

      // Paying needs a reference and a real date that is not after today.
      await call('post', `${run}/pay`, 400, { paymentReference: 'BANK-1', paymentDate: day(-1) });
      await call('post', `${run}/pay`, 400, { ...shown, paymentDate: day(0) });
      await call('post', `${run}/pay`, 400, { ...shown, paymentReference: '  ', paymentDate: day(0) });
      await call('post', `${run}/pay`, 400, { ...shown, paymentReference: 'BANK-1' });
      await call('post', `${run}/pay`, 400, { ...shown, paymentReference: 'BANK-1', paymentDate: '2026-11-31' });
      await call('post', `${run}/pay`, 400, { ...shown, paymentReference: 'BANK-1', paymentDate: day(1) });
      await call('post', `${run}/pay`, 400, { ...shown, paymentReference: 'BANK-1', paymentDate: '0026-12-01' });
      const otherTotal = { expectedNetTotal: '43700.00', paymentReference: 'BANK-1', paymentDate: day(-1) };
      expect(await call('post', `${run}/pay`, 409, otherTotal)).toMatchObject({ code: 'RUN_TOTAL_CHANGED', details: { netTotal: '44700.00' } });
      await call('post', `${run}/pay`, 201, { ...shown, paymentReference: ' BANK-1 ', paymentDate: day(-1) });
      const paid = await call('get', run, 200);
      expect(paid).toMatchObject({ status: 'PAID', paymentReference: 'BANK-1' });
      expect(paid.paymentDate.slice(0, 10)).toBe(day(-1));
      await call('post', `${run}/return`, 409, { reason: 'Too late' });

      // The trail names each step, never an amount.
      const trail = await prisma.auditLog.findMany({ where: { companyId: hr.companyId, entityType: { in: ['EMPLOYEE_SALARY', 'PAYSLIP_Line', 'PAYROLL_RUN', 'PAYROLL_RUN_GENERATED', 'PAYROLL_RUN_REVIEW', 'PAYROLL_RUN_RETURNED', 'PAYROLL_RUN_PAID'] } } });
      expect(new Set(trail.map((entry) => entry.entityType)).size).toBe(7);
      // Line ids are left out: a random id can contain any digits.
      const logged = JSON.stringify(trail.map((entry) => [entry.oldValues, entry.newValues])).replace(/"lineId":"[^"]*"/g, '');
      expect(logged).not.toMatch(/18000|21000|1000|44700|amount|total/i);
    });
  });
});
