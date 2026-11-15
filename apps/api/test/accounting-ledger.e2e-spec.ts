import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { GlVoucherType, Prisma } from '@prisma/client';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { LedgerPostingService } from '../src/modules/accounting/ledger/ledger-posting.service';
import { FiscalYearService } from '../src/modules/accounting/periods/fiscal-year.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

const D = (v: string | number) => new Prisma.Decimal(v);

/**
 * The general ledger's guarantees, enforced by the database itself
 * (accounting roadmap slice 1.3). Several cases bypass the posting service
 * with raw SQL as the app role, to prove the database refuses on its own.
 */
describe('General ledger guarantees (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: LedgerPostingService;
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ledger = app.get(LedgerPostingService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  type Books = WorkflowContext & { accounts: Record<string, string>; periods: { id: string; name: string; startDate: Date; endDate: Date }[] };

  async function companyWithBooks(): Promise<Books> {
    const ctx = await seedWorkflowMasterData(app);
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'accounting', enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
    await authed(app, ctx.token).post('/api/v1/accounting/setup').send({}).expect(201);
    return asCompany(ctx.companyId, async () => {
      const rows = await prisma.glAccount.findMany({ where: { companyId: ctx.companyId } });
      const accounts = Object.fromEntries(rows.filter((r) => r.templateKey).map((r) => [r.templateKey!, r.id]));
      accounts.__group = rows.find((r) => r.code === '1100')!.id;
      const periods = await prisma.accountingPeriod.findMany({ where: { companyId: ctx.companyId }, orderBy: { startDate: 'asc' } });
      return { ...ctx, accounts, periods };
    });
  }

  const asCompany = <T>(companyId: string, work: () => Promise<T>) =>
    TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());

  /** A cash sale of `amount` for `books`, dated `date`. */
  const cashSale = (books: Books, date: Date, amount = 100, sourceId = randomUUID()) => ({
    companyId: books.companyId,
    voucherType: GlVoucherType.JOURNAL,
    sourceType: 'E2E_TEST',
    sourceId,
    sourceEvent: 'POST',
    postingDate: date,
    reference: 'E2E-1',
    lines: [
      { accountId: books.accounts.cash, debit: amount },
      { accountId: books.accounts.sales, credit: amount, shopId: books.shopId },
    ],
  });

  async function errorOf(work: () => Promise<unknown>): Promise<string> {
    try {
      await work();
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    return 'no error';
  }

  it('posts balanced vouchers into open periods, once per event, and the database refuses everything else', async () => {
    if (!E2E_DB_ENABLED) return;
    const books = await companyWithBooks();
    const may = books.periods[1];
    const inMay = new Date(may.startDate.getTime() + 5 * 86_400_000);

    // Posts, records its period, and a replay of the same event posts nothing new.
    const sourceId = randomUUID();
    const first = await asCompany(books.companyId, () => prisma.$transaction((tx) => ledger.post(tx, cashSale(books, inMay, 100, sourceId))));
    expect(first.replayed).toBe(false);
    expect(first.voucher.periodId).toBe(may.id);
    expect(first.voucher.entries.map((e) => [e.debit.toFixed(2), e.credit.toFixed(2)])).toEqual([['100.00', '0.00'], ['0.00', '100.00']]);
    const replay = await asCompany(books.companyId, () => prisma.$transaction((tx) => ledger.post(tx, cashSale(books, inMay, 100, sourceId))));
    expect(replay).toMatchObject({ replayed: true, voucher: { id: first.voucher.id } });
    expect(await asCompany(books.companyId, () => prisma.glVoucher.count({ where: { sourceId } }))).toBe(1);

    // Immutable: no update, delete or truncate, even with raw SQL as the app role.
    const voucherId = first.voucher.id;
    expect(await errorOf(() => asCompany(books.companyId, () => prisma.$executeRaw`UPDATE gl_entries SET debit = 1 WHERE voucher_id = ${voucherId}::uuid AND debit > 0`))).toMatch(/ACCOUNTING_LEDGER_IMMUTABLE/);
    expect(await errorOf(() => asCompany(books.companyId, () => prisma.$executeRaw`DELETE FROM gl_vouchers WHERE id = ${voucherId}::uuid`))).toMatch(/ACCOUNTING_LEDGER_IMMUTABLE/);
    // A plain TRUNCATE stops at the bank reconciliation's foreign key first; with CASCADE it reaches the ledger's own guard.
    expect(await errorOf(() => asCompany(books.companyId, () => prisma.$executeRawUnsafe('TRUNCATE gl_entries')))).toMatch(/ACCOUNTING_LEDGER_IMMUTABLE|permission denied|referenced in a foreign key constraint/);
    expect(await errorOf(() => asCompany(books.companyId, () => prisma.$executeRawUnsafe('TRUNCATE gl_entries CASCADE')))).toMatch(/ACCOUNTING_LEDGER_IMMUTABLE|permission denied/);

    // Unbalanced: a voucher with one line fails when its transaction commits.
    const unbalanced = await errorOf(() =>
      asCompany(books.companyId, () =>
        prisma.$transaction(async (tx) => {
          const id = randomUUID();
          await tx.glVoucher.create({ data: { id, companyId: books.companyId, voucherType: 'JOURNAL', sourceType: 'E2E_RAW', sourceId: randomUUID(), sourceEvent: 'POST', postingDate: inMay } });
          await tx.glEntry.create({ data: { companyId: books.companyId, voucherId: id, accountId: books.accounts.cash, debit: D(5), postingDate: inMay } });
        }),
      ),
    );
    expect(unbalanced).toMatch(/ACCOUNTING_VOUCHER_UNBALANCED/);

    // No lines can be added to a voucher after its transaction committed.
    expect(
      await errorOf(() =>
        asCompany(books.companyId, () =>
          prisma.glEntry.create({ data: { companyId: books.companyId, voucherId, accountId: books.accounts.cash, debit: D(1), postingDate: inMay } }),
        ),
      ),
    ).toMatch(/ACCOUNTING_VOUCHER_CLOSED/);

    // No period covers the date, or the period is locked: refused by the database too.
    expect(await errorOf(() => asCompany(books.companyId, () => prisma.$transaction((tx) => ledger.post(tx, cashSale(books, new Date('2035-01-15'))))))).toMatch(/ACCOUNTING_NO_PERIOD/);
    const april = books.periods[0];
    await asCompany(books.companyId, () => prisma.accountingPeriod.update({ where: { id: april.id }, data: { status: 'LOCKED' } }));
    expect(await errorOf(() => asCompany(books.companyId, () => prisma.$transaction((tx) => ledger.post(tx, cashSale(books, april.startDate)))))).toMatch(/ACCOUNTING_PERIOD_NOT_OPEN/);

    // Group and frozen accounts take no postings, even bypassing the service.
    const rawTwoLines = (accountId: string) =>
      asCompany(books.companyId, () =>
        prisma.$transaction(async (tx) => {
          const id = randomUUID();
          await tx.glVoucher.create({ data: { id, companyId: books.companyId, voucherType: 'JOURNAL', sourceType: 'E2E_RAW', sourceId: randomUUID(), sourceEvent: 'POST', postingDate: inMay } });
          await tx.glEntry.create({ data: { companyId: books.companyId, voucherId: id, accountId, debit: D(5), postingDate: inMay } });
          await tx.glEntry.create({ data: { companyId: books.companyId, voucherId: id, accountId: books.accounts.cash, credit: D(5), postingDate: inMay } });
        }),
      );
    expect(await errorOf(() => rawTwoLines(books.accounts.__group))).toMatch(/ACCOUNTING_ACCOUNT_NOT_POSTABLE.*is a group/);
    await asCompany(books.companyId, () => prisma.glAccount.update({ where: { id: books.accounts.petty_cash }, data: { isFrozen: true } }));
    expect(await errorOf(() => rawTwoLines(books.accounts.petty_cash))).toMatch(/ACCOUNTING_ACCOUNT_NOT_POSTABLE.*frozen/);

    // Reversal: a mirror voucher, once; a reversal is not reversed again.
    const reversal = await asCompany(books.companyId, () =>
      prisma.$transaction((tx) => ledger.reverse(tx, { companyId: books.companyId, voucherId, postingDate: inMay })),
    );
    expect(reversal.replayed).toBe(false);
    expect(reversal.voucher.reversesVoucherId).toBe(voucherId);
    expect(reversal.voucher.entries.map((e) => [e.debit.toFixed(2), e.credit.toFixed(2)])).toEqual([['0.00', '100.00'], ['100.00', '0.00']]);
    const again = await asCompany(books.companyId, () => prisma.$transaction((tx) => ledger.reverse(tx, { companyId: books.companyId, voucherId, postingDate: inMay })));
    expect(again).toMatchObject({ replayed: true, voucher: { id: reversal.voucher.id } });
    expect(
      await errorOf(() => asCompany(books.companyId, () => prisma.$transaction((tx) => ledger.reverse(tx, { companyId: books.companyId, voucherId: reversal.voucher.id, postingDate: inMay })))),
    ).toMatch(/cannot itself be reversed/);

    // Trial balance of everything posted is zero.
    const totals = await asCompany(books.companyId, () => prisma.glEntry.aggregate({ where: { companyId: books.companyId }, _sum: { debit: true, credit: true } }));
    expect(totals._sum.debit!.toFixed(2)).toBe(totals._sum.credit!.toFixed(2));

    // Another company sees none of these vouchers.
    const other = await companyWithBooks();
    expect(await asCompany(other.companyId, () => prisma.glVoucher.count({ where: { id: voucherId } }))).toBe(0);
    expect(await asCompany(other.companyId, () => prisma.glEntry.count({ where: { voucherId } }))).toBe(0);
  });

  it('locking a period waits for a post already under way, and refuses posts after it', async () => {
    if (!E2E_DB_ENABLED) return;
    const books = await companyWithBooks();
    const june = books.periods[2];
    const inJune = new Date(june.startDate.getTime() + 2 * 86_400_000);
    const fiscalYears = app.get(FiscalYearService);

    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let posted = false;
    const posting = asCompany(books.companyId, () =>
      prisma.$transaction(
        async (tx) => {
          await ledger.post(tx, cashSale(books, inJune, 40));
          await gate; // holds the shared books lock while the lock below is requested
          posted = true;
        },
        { timeout: 30_000 },
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    let locked = false;
    const locking = asCompany(books.companyId, () =>
      fiscalYears.setPeriodStatus({ id: books.user.id } as never, books.companyId, june.id, 'LOCKED').then(() => (locked = true)),
    );
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(locked).toBe(false); // waiting on the post's shared lock
    release();
    await posting;
    await locking;
    expect(posted).toBe(true);
    expect(locked).toBe(true);
    // The post committed before the lock; a post after it is refused.
    expect(await asCompany(books.companyId, () => prisma.glVoucher.count({ where: { companyId: books.companyId, periodId: june.id } }))).toBe(1);
    expect(await errorOf(() => asCompany(books.companyId, () => prisma.$transaction((tx) => ledger.post(tx, cashSale(books, inJune)))))).toMatch(/ACCOUNTING_PERIOD_NOT_OPEN/);
  });

  it('deleting a company still removes its whole ledger, while a direct delete of ledger rows is refused', async () => {
    if (!E2E_DB_ENABLED) return;
    const books = await companyWithBooks();
    const inMay = new Date(books.periods[1].startDate.getTime() + 86_400_000);
    await asCompany(books.companyId, () => prisma.$transaction((tx) => ledger.post(tx, cashSale(books, inMay))));

    const direct = await errorOf(() => TenantContext.runWithSystemAccess(() => prisma.$executeRaw`DELETE FROM gl_vouchers WHERE company_id = ${books.companyId}::uuid`));
    expect(direct).toMatch(/ACCOUNTING_LEDGER_IMMUTABLE/);

    const outcome = await errorOf(() => TenantContext.runWithSystemAccess(() => prisma.$executeRaw`DELETE FROM companies WHERE id = ${books.companyId}::uuid`));
    if (outcome === 'no error') {
      expect(await TenantContext.runWithSystemAccess(() => prisma.glVoucher.count({ where: { companyId: books.companyId } }))).toBe(0);
      expect(await TenantContext.runWithSystemAccess(() => prisma.glEntry.count({ where: { companyId: books.companyId } }))).toBe(0);
    } else {
      // Something outside accounting (e.g. usage meters) holds the company; the ledger must not be what blocks it.
      expect(outcome).not.toMatch(/gl_vouchers|gl_entries|gl_accounts|accounting_periods|ACCOUNTING_/);
    }
  });
});
