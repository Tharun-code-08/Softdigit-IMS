import type { INestApplication } from '@nestjs/common';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Line = { entryId: string; reference: string | null; debit: string; credit: string; balance: string };
type Ledger = { openingBalance: string; closingBalance: string; totals: { debit: string; credit: string }; lines: Line[]; truncated?: boolean; nextCursor?: string | null };

/** The general ledger page by page: against the whole list of the same days, on a real database. */
describe('General ledger in pages (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (E2E_DB_ENABLED) app = await createE2eApp();
  });
  afterAll(async () => {
    if (app) await app.close();
  });

  it('gives the lines of the whole list, newest first, with the same balances on every page', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const { accounts, booksStartDate: today } = await activateBooks(app, ctx);
    for (const [amount, side] of [[500, 'in'], [120.5, 'out'], [30, 'out'], [75.25, 'in'], [10, 'out']] as const) {
      const [cash, rent] = side === 'in' ? ['debit', 'credit'] : ['credit', 'debit'];
      const lines = [{ accountId: accounts.cash, [cash]: amount, shopId: ctx.shopId }, { accountId: accounts.office_rent, [rent]: amount, shopId: ctx.shopId }];
      const entry = unwrap<{ id: string }>((await api.post('/api/v1/accounting/journal-entries').send({ postingDate: today, lines }).expect(201)).body);
      await api.post(`/api/v1/accounting/journal-entries/${entry.id}/submit`).send({}).expect(201);
    }
    const read = async (query: object, status = 200) => unwrap<Ledger>((await api.get('/api/v1/accounting/reports/general-ledger').query({ accountId: accounts.cash, from: today, to: today, ...query }).expect(status)).body);

    const whole = await read({});
    expect(whole).toMatchObject({ openingBalance: '0.00', closingBalance: '414.75', truncated: false });
    expect(whole).not.toHaveProperty('nextCursor');

    const seen: Line[] = [];
    let cursor: string | undefined;
    do {
      const page = await read({ take: 2, ...(cursor ? { cursor } : {}) });
      expect([page.openingBalance, page.closingBalance, page.totals]).toEqual([whole.openingBalance, whole.closingBalance, whole.totals]);
      seen.push(...page.lines);
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toEqual([...whole.lines].reverse());

    // A page belongs to its account, and its size has a limit.
    await read({ accountId: accounts.office_rent, cursor: whole.lines[0].entryId, take: 2 }, 400);
    await read({ take: 101 }, 400);

    // Emptied, and on the next day nothing moves: the trial balance has the account only when it is asked for.
    const day = (days: number) => new Date(Date.parse(`${today.slice(0, 10)}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
    const back = unwrap<{ id: string }>((await api.post('/api/v1/accounting/journal-entries').send({ postingDate: today, lines: [{ accountId: accounts.cash, credit: 414.75, shopId: ctx.shopId }, { accountId: accounts.office_rent, debit: 414.75, shopId: ctx.shopId }] }).expect(201)).body);
    await api.post(`/api/v1/accounting/journal-entries/${back.id}/submit`).send({}).expect(201);
    const cashIn = async (query: object) => unwrap<{ rows: { accountId: string }[] }>((await api.get('/api/v1/accounting/reports/trial-balance').query({ from: day(1), to: day(1), ...query }).expect(200)).body).rows.some(({ accountId }) => accountId === accounts.cash);
    expect([await cashIn({}), await cashIn({ cashAtZero: false }), await cashIn({ cashAtZero: true })]).toEqual([false, false, true]);

    // Another company does not find the account.
    const other = await seedWorkflowMasterData(app);
    await activateBooks(app, other);
    await authed(app, other.token).get('/api/v1/accounting/reports/general-ledger').query({ accountId: accounts.cash, take: 2 }).expect(404);
  });
});
