import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { activateBooks, accountBalance } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Recurring = { id: string; status: string; nextRunDate: string | null; lastRunDate: string | null; upcoming: string[]; amount: string };
type Run = { id: string; date: string; status: string; note: string | null; journal: { entryNumber: string; status: string } | null };
type Summary = { made: number; posted: number; pendingApproval: number; drafts: number; failed: { name: string; date: string; reason: string }[] };

const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * Recurring journals (accounting roadmap slice 6.6): a journal made again on a schedule, posted when each date comes
 * (or left as a draft), a date that cannot be made recorded with its reason and tried again, and schedules paused,
 * resumed and ended.
 */
describe('Recurring journals (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const messageOf = (res: Response) => String(res.body?.error?.message ?? res.body?.message ?? '');

  async function setUp() {
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const lines = (accountId: string, amount: number) => [
      { accountId, debit: amount, shopId: ctx.shopId },
      { accountId: accounts.cash, credit: amount },
    ];
    return { ctx, api, today, accounts, lines };
  }

  it('posts each date as it comes, leaves drafts when asked, and records and retries a refused date', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, today, accounts, lines } = await setUp();

    const rent = ok<Recurring>(
      await api.post('/api/v1/accounting/recurring-journals').send({ name: 'Shop rent', frequency: 'MONTHLY', startDate: today, remarks: 'Monthly rent', lines: lines(accounts.office_rent, 1000) }),
    );
    expect([rent.status, rent.nextRunDate, rent.amount, rent.upcoming[0]]).toEqual(['ACTIVE', today, '1000.00', today]);

    const first = ok<Summary>(await api.post('/api/v1/accounting/recurring-journals/run').send({}));
    expect([first.made, first.posted, first.failed]).toEqual([1, 1, []]);
    expect(await accountBalance(app, ctx.companyId, accounts.office_rent)).toBe('1000.00');
    const detail = ok<Recurring & { runs: Run[] }>(await api.get(`/api/v1/accounting/recurring-journals/${rent.id}`));
    expect(detail.runs.map((r) => [r.date, r.status, r.journal?.status])).toEqual([[today, 'POSTED', 'POSTED']]);
    expect(detail.lastRunDate).toBe(today);
    expect(detail.nextRunDate! > today).toBe(true);
    // The journal it made: posted on the date, marked as made by the schedule, with the schedule's remarks.
    const journals = ok<{ generatedBy: string | null; remarks: string | null; status: string; postingDate: string }[]>(await api.get('/api/v1/accounting/journal-entries'));
    const made = journals.find((j) => j.generatedBy === `RECURRING:${rent.id}`)!;
    expect([made.status, made.remarks, made.postingDate.slice(0, 10)]).toEqual(['POSTED', 'Monthly rent', today]);

    // Nothing more is due today.
    expect(ok<Summary>(await api.post('/api/v1/accounting/recurring-journals/run').send({})).made).toBe(0);

    // Left as drafts when they are not to be posted automatically.
    const review = ok<Recurring>(
      await api.post('/api/v1/accounting/recurring-journals').send({ name: 'Accrued electricity', frequency: 'DAILY', startDate: today, postAutomatically: false, lines: lines(accounts.utilities, 200) }),
    );
    expect(ok<Summary>(await api.post('/api/v1/accounting/recurring-journals/run').send({})).drafts).toBe(1);
    const reviewRuns = ok<{ runs: Run[]; nextRunDate: string }>(await api.get(`/api/v1/accounting/recurring-journals/${review.id}`));
    expect(reviewRuns.runs.map((r) => [r.status, r.journal?.status])).toEqual([['DRAFT', 'DRAFT']]);
    expect(reviewRuns.nextRunDate).toBe(shift(today, 1));
    expect(await accountBalance(app, ctx.companyId, accounts.utilities)).toBe('0.00');

    // Over a budget set to stop, the date is refused: recorded with the reason, and the schedule moves on.
    const costCenters = ok<{ id: string; shopId: string | null }[]>(await api.get('/api/v1/accounting/cost-centers'));
    const fy = ok<{ id: string; startDate: string; endDate: string }[]>(await api.get('/api/v1/accounting/fiscal-years')).find((f) => f.startDate.slice(0, 10) <= today && today <= f.endDate.slice(0, 10))!;
    const budget = ok<{ id: string }>(
      await api.post('/api/v1/accounting/budgets').send({ fiscalYearId: fy.id, costCenterId: costCenters.find((c) => c.shopId === ctx.shopId)!.id, annualAction: 'STOP', monthlyAction: 'IGNORE', accounts: [{ accountId: accounts.office_rent, amount: 1500 }] }),
    );
    ok(await api.post(`/api/v1/accounting/budgets/${budget.id}/activate`).send({}));
    const cleaning = ok<Recurring>(
      await api.post('/api/v1/accounting/recurring-journals').send({ name: 'Cleaning', frequency: 'WEEKLY', startDate: today, lines: lines(accounts.office_rent, 1000) }),
    );
    const refused = ok<Summary>(await api.post('/api/v1/accounting/recurring-journals/run').send({}));
    expect(refused.made).toBe(0);
    expect(refused.failed.map((f) => [f.name, f.date])).toEqual([['Cleaning', today]]);
    expect(refused.failed[0].reason).toContain('Over budget: 5202 Office Rent');
    const failedRun = ok<{ runs: Run[]; nextRunDate: string }>(await api.get(`/api/v1/accounting/recurring-journals/${cleaning.id}`));
    expect(failedRun.runs.map((r) => [r.status, r.journal])).toEqual([['FAILED', null]]);
    expect(failedRun.nextRunDate).toBe(shift(today, 7));
    expect(await accountBalance(app, ctx.companyId, accounts.office_rent)).toBe('1000.00');

    // Once the budget is out of the way, the failed date is tried again and posts.
    ok(await api.post(`/api/v1/accounting/budgets/${budget.id}/cancel`).send({ reason: 'Rent agreed' }));
    const retried = ok<Summary>(await api.post(`/api/v1/accounting/recurring-journals/runs/${failedRun.runs[0].id}/retry`).send({}));
    expect([retried.made, retried.posted]).toEqual([1, 1]);
    expect(await accountBalance(app, ctx.companyId, accounts.office_rent)).toBe('2000.00');
    const again = await api.post(`/api/v1/accounting/recurring-journals/runs/${failedRun.runs[0].id}/retry`).send({});
    expect(again.status).toBe(404);
  });

  it('leaves a journal over the approval threshold as a draft without an approver, and pauses, resumes and ends', async () => {
    if (!E2E_DB_ENABLED) return;
    const { api, today, accounts, lines } = await setUp();
    ok(await api.patch('/api/v1/accounting/settings').send({ journalApprovalThreshold: 500 }));
    const salaries = ok<Recurring>(
      await api.post('/api/v1/accounting/recurring-journals').send({ name: 'Salary provision', frequency: 'MONTHLY', startDate: today, repeatOnLastDay: true, lines: lines(accounts.salaries, 90000) }),
    );
    // On the last day of the month: due today only when today is the month's last day.
    const monthEnd = salaries.nextRunDate!;
    expect(monthEnd >= today).toBe(true);
    expect(Number(monthEnd.slice(8, 10))).toBe(new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate());

    const overThreshold = ok<Recurring>(
      await api.post('/api/v1/accounting/recurring-journals').send({ name: 'Security services', frequency: 'DAILY', startDate: today, lines: lines(accounts.repairs_maintenance, 800) }),
    );
    const run = ok<Summary>(await api.post('/api/v1/accounting/recurring-journals/run').send({}));
    expect(run.failed).toEqual([]);
    const security = ok<{ runs: Run[] }>(await api.get(`/api/v1/accounting/recurring-journals/${overThreshold.id}`));
    expect(security.runs.map((r) => [r.status, r.journal?.status])).toEqual([['DRAFT', 'DRAFT']]);
    expect(security.runs[0].note).toMatch(/needs an approver and none is named: left as a draft/);

    // Paused: skipped; resumed: carries on from the next date to come; ended: for good.
    const paused = ok<Recurring>(await api.post(`/api/v1/accounting/recurring-journals/${overThreshold.id}/pause`).send({}));
    expect(paused.status).toBe('PAUSED');
    expect((await api.post(`/api/v1/accounting/recurring-journals/${overThreshold.id}/pause`).send({})).status).toBe(409);
    const resumed = ok<Recurring>(await api.post(`/api/v1/accounting/recurring-journals/${overThreshold.id}/resume`).send({}));
    expect([resumed.status, resumed.nextRunDate]).toEqual(['ACTIVE', shift(today, 1)]);
    const ended = ok<Recurring>(await api.post(`/api/v1/accounting/recurring-journals/${overThreshold.id}/end`).send({}));
    expect([ended.status, ended.nextRunDate]).toEqual(['ENDED', null]);
    // It made a journal, so it is ended rather than deleted; one that made nothing can be deleted.
    expect((await api.delete(`/api/v1/accounting/recurring-journals/${overThreshold.id}`)).status).toBe(409);
    const unused = ok<Recurring>(
      await api.post('/api/v1/accounting/recurring-journals').send({ name: 'Unused', frequency: 'YEARLY', startDate: shift(today, 30), lines: lines(accounts.insurance, 100) }),
    );
    ok(await api.delete(`/api/v1/accounting/recurring-journals/${unused.id}`));
  });

  it('checks its lines and dates as a journal would be checked', async () => {
    if (!E2E_DB_ENABLED) return;
    const { api, today, accounts, lines } = await setUp();
    const base = { name: 'Checked', frequency: 'MONTHLY', startDate: today, lines: lines(accounts.office_rent, 100) };
    const unbalanced = await api.post('/api/v1/accounting/recurring-journals').send({ ...base, lines: [{ accountId: accounts.office_rent, debit: 100, shopId: base.lines[0].shopId }, { accountId: accounts.cash, credit: 90 }] });
    expect(unbalanced.status).toBe(400);
    expect(messageOf(unbalanced)).toMatch(/must be equal/);
    const opening = await api.post('/api/v1/accounting/recurring-journals').send({ ...base, entryType: 'OPENING' });
    expect(opening.status).toBe(400);
    const early = await api.post('/api/v1/accounting/recurring-journals').send({ ...base, startDate: shift(today, -1) });
    expect(early.status).toBe(400);
    expect(messageOf(early)).toMatch(/books start/);
    const backwards = await api.post('/api/v1/accounting/recurring-journals').send({ ...base, endDate: shift(today, -1) });
    expect(backwards.status).toBe(400);
    ok(await api.post('/api/v1/accounting/recurring-journals').send(base));
    expect((await api.post('/api/v1/accounting/recurring-journals').send(base)).status).toBe(409);
  });
});
