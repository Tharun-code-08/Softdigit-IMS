import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

type ShareType = { id: string; name: string; faceValue: string; authorisedShares: number | null; issued?: number; unissued?: number | null; paidUp?: string; holders?: number; inUse?: boolean };
type Holder = { id: string; folioNumber: string; name: string; isActive: boolean; holdings?: { shareType: string; shares: number }[]; inRegister?: boolean };
type Entry = {
  id: string;
  entryNumber: number;
  kind: string;
  date: string;
  from: { name: string } | null;
  to: { name: string } | null;
  shares: number;
  amount: string | null;
  remarks: string | null;
  reverses: { entryNumber: number } | null;
  reversedBy: { entryNumber: number } | null;
  posted: boolean;
};
type Balance = {
  asOf: string | null;
  rows: { shareholder: { name: string; folioNumber: string }; shareType: { name: string }; shares: number; faceValue: string; percentOfClass: string }[];
  classes: { shareType: { name: string }; issued: number; authorised: number | null; unissued: number | null; paidUp: string; holders: number }[];
  paidUp: string;
};

/**
 * The share register (accounting roadmap slice 7.3): classes of share, shareholders, and issues, transfers and
 * buy-backs that are never edited, only reversed; holdings on any day; an issue posted to the books with its money.
 */
describe('Share register (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const messageOf = (res: Response) => String(res.body?.error?.message ?? res.body?.message ?? '');
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  it('keeps the register: issues, transfers and buy-backs, holdings on any day, and nothing that cannot be', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const [d1, d2] = [shift(today, -30), shift(today, -10)];
    await activateBooks(app, ctx);

    // Classes: equity with 10,000 authorised, preference without a limit. A name is used once.
    const equity = ok<ShareType>(await api.post('/api/v1/accounting/share-types').send({ name: 'Equity shares', faceValue: 10, authorisedShares: 10000 }));
    const preference = ok<ShareType>(await api.post('/api/v1/accounting/share-types').send({ name: 'Preference shares', shareClass: 'PREFERENCE', faceValue: 100 }));
    expect((await api.post('/api/v1/accounting/share-types').send({ name: 'Equity shares', faceValue: 1 })).status).toBe(409);

    // Shareholders: folios run on unless one is given; a folio is used once; a PAN must look like one.
    const asha = ok<Holder>(await api.post('/api/v1/accounting/shareholders').send({ name: 'Asha Raman', pan: 'abcpr1234k' }));
    const ravi = ok<Holder>(await api.post('/api/v1/accounting/shareholders').send({ name: 'Ravi Kumar' }));
    const meena = ok<Holder>(await api.post('/api/v1/accounting/shareholders').send({ name: 'Meena Holdings Pvt Ltd', kind: 'COMPANY', folioNumber: 'M-7' }));
    expect([asha.folioNumber, ravi.folioNumber, meena.folioNumber]).toEqual(['F-0001', 'F-0002', 'M-7']);
    expect((await api.post('/api/v1/accounting/shareholders').send({ name: 'Someone else', folioNumber: 'M-7' })).status).toBe(409);
    expect((await api.post('/api/v1/accounting/shareholders').send({ name: 'Bad PAN', pan: '12345' })).status).toBe(400);

    const record = (body: Record<string, unknown>) => api.post('/api/v1/accounting/share-transfers').send({ shareTypeId: equity.id, ...body });
    // Two issues a month ago use up the authorised shares.
    const first = ok<Entry>(await record({ kind: 'ISSUE', transferDate: d1, toShareholderId: asha.id, shares: 6000, pricePerShare: 10, certificateNumber: 'SC-1', distinctiveFrom: 1, distinctiveTo: 6000 }));
    expect([first.entryNumber, first.kind, first.to?.name, first.amount, first.posted]).toEqual([1, 'ISSUE', 'Asha Raman', '60000.00', false]);
    ok<Entry>(await record({ kind: 'ISSUE', transferDate: d1, toShareholderId: ravi.id, shares: 4000, pricePerShare: 10 }));
    const over = await record({ kind: 'ISSUE', transferDate: today, toShareholderId: ravi.id, shares: 1 });
    expect(over.status).toBe(409);
    expect(messageOf(over)).toMatch(/10000 authorised shares: this would put 1 more/);

    // A transfer ten days ago; nobody parts with more than they hold.
    const transfer = ok<Entry>(await record({ kind: 'TRANSFER', transferDate: d2, fromShareholderId: asha.id, toShareholderId: meena.id, shares: 1500, pricePerShare: 42.5 }));
    expect([transfer.entryNumber, transfer.amount]).toEqual([3, '63750.00']);
    const tooMany = await record({ kind: 'TRANSFER', transferDate: today, fromShareholderId: ravi.id, toShareholderId: meena.id, shares: 4001 });
    expect(tooMany.status).toBe(409);
    expect(messageOf(tooMany)).toMatch(/Ravi Kumar holds 4000 Equity shares on .*: 4001 cannot leave/);
    // Dated before the transfer above, it would leave Asha short when that transfer comes.
    const backDated = await record({ kind: 'TRANSFER', transferDate: shift(d2, -1), fromShareholderId: asha.id, toShareholderId: ravi.id, shares: 5000 });
    expect(backDated.status).toBe(409);
    expect(messageOf(backDated)).toMatch(/Asha Raman would be 500 Equity shares short on .* \(entry 3\)/);
    // The company buys 1,000 back from Ravi today.
    ok<Entry>(await record({ kind: 'BUYBACK', transferDate: today, fromShareholderId: ravi.id, shares: 1000, pricePerShare: 12 }));

    // What an entry must say.
    expect((await record({ kind: 'ISSUE', transferDate: shift(today, 1), toShareholderId: asha.id, shares: 1 })).status).toBe(400);
    expect((await record({ kind: 'ISSUE', transferDate: today, fromShareholderId: ravi.id, toShareholderId: asha.id, shares: 1 })).status).toBe(400);
    expect((await record({ kind: 'TRANSFER', transferDate: today, fromShareholderId: asha.id, toShareholderId: asha.id, shares: 1 })).status).toBe(400);
    const numbers = await record({ kind: 'TRANSFER', transferDate: today, fromShareholderId: asha.id, toShareholderId: ravi.id, shares: 10, distinctiveFrom: 1, distinctiveTo: 9 });
    expect(numbers.status).toBe(400);
    expect(messageOf(numbers)).toMatch(/are 9 shares, not 10/);

    // Holdings now, with each one's share of the class, and the class against its authorised shares.
    const now = ok<Balance>(await api.get('/api/v1/accounting/share-balance'));
    expect(now.rows.map((r) => [r.shareholder.name, r.shares, r.faceValue, r.percentOfClass])).toEqual([
      ['Asha Raman', 4500, '45000.00', '50.00'],
      ['Ravi Kumar', 3000, '30000.00', '33.33'],
      ['Meena Holdings Pvt Ltd', 1500, '15000.00', '16.67'],
    ]);
    expect(now.classes.find((c) => c.shareType.name === 'Equity shares')).toMatchObject({ issued: 9000, authorised: 10000, unissued: 1000, paidUp: '90000.00', holders: 3 });
    expect(now.paidUp).toBe('90000.00');
    // As it stood the day before the transfer.
    const before = ok<Balance>(await api.get(`/api/v1/accounting/share-balance?asOf=${shift(d2, -1)}`));
    expect(before.rows.map((r) => [r.shareholder.name, r.shares])).toEqual([
      ['Asha Raman', 6000],
      ['Ravi Kumar', 4000],
    ]);
    expect(before.classes.find((c) => c.shareType.name === 'Equity shares')).toMatchObject({ issued: 10000, unissued: 0 });

    // The ledger, latest first, and for one shareholder; the register of members with holdings; CSVs.
    expect(ok<Entry[]>(await api.get('/api/v1/accounting/share-transfers')).map((e) => [e.entryNumber, e.kind])).toEqual([
      [4, 'BUYBACK'],
      [3, 'TRANSFER'],
      [2, 'ISSUE'],
      [1, 'ISSUE'],
    ]);
    expect(ok<Entry[]>(await api.get(`/api/v1/accounting/share-transfers?shareholderId=${meena.id}`)).map((e) => e.entryNumber)).toEqual([3]);
    const members = ok<Holder[]>(await api.get('/api/v1/accounting/shareholders'));
    expect(members.find((m) => m.id === asha.id)).toMatchObject({ holdings: [{ shareType: 'Equity shares', shares: 4500 }], inRegister: true });
    const balanceCsv = await api.get('/api/v1/accounting/share-balance/csv');
    expect(balanceCsv.status).toBe(200);
    expect(balanceCsv.text).toContain('"F-0001","Asha Raman","Equity shares","4500","45000","50"');
    const ledgerCsv = await api.get('/api/v1/accounting/share-transfers/csv');
    expect(ledgerCsv.text).toContain('"Buy-back"');
    expect(ledgerCsv.text).toContain('"1 to 6000"');

    // An entry is undone by one going the other way, but not while its shares have moved on.
    const blocked = await api.post(`/api/v1/accounting/share-transfers/${first.id}/reverse`).send({ reason: 'Wrong folio' });
    expect(blocked.status).toBe(409);
    expect(messageOf(blocked)).toMatch(/Asha Raman would be 1500 Equity shares short .* \(entry 3\)/);
    const undone = ok<Entry>(await api.post(`/api/v1/accounting/share-transfers/${transfer.id}/reverse`).send({ reason: 'Transfer deed rejected' }));
    expect([undone.entryNumber, undone.kind, undone.date, undone.from?.name, undone.to?.name, undone.shares, undone.reverses?.entryNumber]).toEqual([5, 'TRANSFER', d2, 'Meena Holdings Pvt Ltd', 'Asha Raman', 1500, 3]);
    expect(undone.remarks).toBe('Reversal of entry 3: Transfer deed rejected');
    expect((await api.post(`/api/v1/accounting/share-transfers/${transfer.id}/reverse`).send({ reason: 'Again' })).status).toBe(409);
    expect((await api.post(`/api/v1/accounting/share-transfers/${undone.id}/reverse`).send({ reason: 'Undo the undo' })).status).toBe(409);
    expect(ok<Balance>(await api.get('/api/v1/accounting/share-balance')).rows.map((r) => [r.shareholder.name, r.shares])).toEqual([
      ['Asha Raman', 6000],
      ['Ravi Kumar', 3000],
    ]);
    expect(ok<Entry[]>(await api.get('/api/v1/accounting/share-transfers')).find((e) => e.entryNumber === 3)?.reversedBy?.entryNumber).toBe(5);

    // The entries are history: the database itself refuses a change or a delete.
    await expect(asSystem(() => prisma.shareTransfer.update({ where: { id: first.id }, data: { shares: 1 } }))).rejects.toThrow(/ACCOUNTING_LEDGER_IMMUTABLE/);
    await expect(asSystem(() => prisma.shareTransfer.delete({ where: { id: first.id } }))).rejects.toThrow(/ACCOUNTING_LEDGER_IMMUTABLE/);

    // A class in the register keeps its face value and cannot authorise fewer shares than were in issue.
    const typeBody = { name: 'Equity shares', faceValue: 10, authorisedShares: 10000 };
    expect((await api.patch(`/api/v1/accounting/share-types/${equity.id}`).send({ ...typeBody, faceValue: 5 })).status).toBe(409);
    expect((await api.patch(`/api/v1/accounting/share-types/${equity.id}`).send({ ...typeBody, authorisedShares: 9500 })).status).toBe(409);
    expect(ok<ShareType>(await api.patch(`/api/v1/accounting/share-types/${equity.id}`).send({ ...typeBody, authorisedShares: 12000 })).authorisedShares).toBe(12000);
    expect(ok<ShareType[]>(await api.get('/api/v1/accounting/share-types')).find((t) => t.id === equity.id)).toMatchObject({ issued: 9000, unissued: 3000, paidUp: '90000.00', holders: 2, inUse: true });
    expect((await api.delete(`/api/v1/accounting/share-types/${equity.id}`)).status).toBe(409);
    expect(ok<{ deleted: boolean }>(await api.delete(`/api/v1/accounting/share-types/${preference.id}`))).toEqual({ deleted: true });

    // A shareholder in the register stays; one made inactive is given no more shares.
    expect((await api.delete(`/api/v1/accounting/shareholders/${meena.id}`)).status).toBe(409);
    ok(await api.patch(`/api/v1/accounting/shareholders/${meena.id}`).send({ name: 'Meena Holdings Pvt Ltd', kind: 'COMPANY', isActive: false }));
    const toInactive = await record({ kind: 'TRANSFER', transferDate: today, fromShareholderId: asha.id, toShareholderId: meena.id, shares: 10 });
    expect(toInactive.status).toBe(400);
    expect(messageOf(toInactive)).toMatch(/inactive/);
    const spare = ok<Holder>(await api.post('/api/v1/accounting/shareholders').send({ name: 'Never a member' }));
    expect(ok<{ deleted: boolean }>(await api.delete(`/api/v1/accounting/shareholders/${spare.id}`))).toEqual({ deleted: true });
  });

  it('posts an issue to the books with its money, at par or at a premium, and reverses it', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const bank = ok<{ id: string; code: string }[]>(await api.get('/api/v1/accounting/accounts')).find((a) => a.code === '1121')!.id;
    const balances = async () => [await accountBalance(app, ctx.companyId, bank), await accountBalance(app, ctx.companyId, accounts.share_capital), await accountBalance(app, ctx.companyId, accounts.reserves_surplus)];

    const equity = ok<ShareType>(await api.post('/api/v1/accounting/share-types').send({ name: 'Equity shares', faceValue: 10 }));
    const asha = ok<Holder>(await api.post('/api/v1/accounting/shareholders').send({ name: 'Asha Raman' }));
    const issue = (body: Record<string, unknown>) => api.post('/api/v1/accounting/share-transfers').send({ kind: 'ISSUE', transferDate: today, shareTypeId: equity.id, toShareholderId: asha.id, ...body });

    // Above face value, the premium needs an equity account; the money comes into cash or bank; not below face value.
    const noPremium = await issue({ shares: 1000, pricePerShare: 25, accountId: bank });
    expect(noPremium.status).toBe(400);
    expect(messageOf(noPremium)).toMatch(/above face value: choose the equity account/);
    expect((await issue({ shares: 1000, pricePerShare: 25, accountId: bank, premiumAccountId: accounts.sales })).status).toBe(400);
    expect((await issue({ shares: 1000, pricePerShare: 25, accountId: accounts.sales, premiumAccountId: accounts.reserves_surplus })).status).toBe(400);
    const belowFace = await issue({ shares: 1000, pricePerShare: 8, accountId: bank });
    expect(belowFace.status).toBe(400);
    expect(messageOf(belowFace)).toMatch(/face value of 10.00/);
    expect((await issue({ shares: 1000, accountId: bank })).status).toBe(400);
    expect((await issue({ shares: 1000, pricePerShare: 25, premiumAccountId: accounts.reserves_surplus })).status).toBe(400);
    expect(await balances()).toEqual(['0.00', '0.00', '0.00']);

    // 1,000 shares at 25: 25,000 into the bank, 10,000 to Share Capital, 15,000 premium.
    const atPremium = ok<Entry>(await issue({ shares: 1000, pricePerShare: 25, accountId: bank, premiumAccountId: accounts.reserves_surplus }));
    expect([atPremium.amount, atPremium.posted]).toEqual(['25000.00', true]);
    expect(await balances()).toEqual(['25000.00', '-10000.00', '-15000.00']);
    // 500 at par: no premium account needed.
    ok<Entry>(await issue({ shares: 500, pricePerShare: 10, accountId: bank }));
    expect(await balances()).toEqual(['30000.00', '-15000.00', '-15000.00']);

    // Only an issue is posted from here.
    const other = ok<Holder>(await api.post('/api/v1/accounting/shareholders').send({ name: 'Ravi Kumar' }));
    const transferWithMoney = await api.post('/api/v1/accounting/share-transfers').send({ kind: 'TRANSFER', transferDate: today, shareTypeId: equity.id, fromShareholderId: asha.id, toShareholderId: other.id, shares: 10, accountId: bank });
    expect(transferWithMoney.status).toBe(400);

    // Before the books start nothing can post; the register alone can still be written.
    const early = await issue({ transferDate: shift(today, -5), shares: 100, pricePerShare: 10, accountId: bank });
    expect(early.status).toBe(400);
    expect(messageOf(early)).toMatch(/The books start on .*; nothing can be posted with an earlier date/);
    expect(ok<Entry>(await issue({ transferDate: shift(today, -5), shares: 100, pricePerShare: 10 })).posted).toBe(false);
    expect(await balances()).toEqual(['30000.00', '-15000.00', '-15000.00']);

    // Reversing the premium issue reverses its voucher with it.
    const undone = ok<Entry>(await api.post(`/api/v1/accounting/share-transfers/${atPremium.id}/reverse`).send({ reason: 'Allotment cancelled' }));
    expect([undone.posted, undone.reverses?.entryNumber, undone.from?.name, undone.to]).toEqual([true, atPremium.entryNumber, 'Asha Raman', null]);
    expect(await balances()).toEqual(['5000.00', '-5000.00', '0.00']);
    expect(ok<Balance>(await api.get('/api/v1/accounting/share-balance')).rows.map((r) => [r.shareholder.name, r.shares])).toEqual([['Asha Raman', 600]]);
  });

  it('writes the register without active books, and posts nothing', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    // The accounting module on and the books set up, but not activated.
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'accounting', enabled: true, actorId: ctx.user.id });
    const active = await asSystem(() => prisma.configVersion.findFirst({ where: { companyId: ctx.companyId }, orderBy: { version: 'desc' }, select: { version: true } }));
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: active?.version ?? 0, actorId: ctx.user.id });
    await api.post('/api/v1/accounting/setup').send({}).expect(201);
    const cash = ok<{ id: string; templateKey: string | null }[]>(await api.get('/api/v1/accounting/accounts')).find((a) => a.templateKey === 'cash')!.id;

    const equity = ok<ShareType>(await api.post('/api/v1/accounting/share-types').send({ name: 'Equity shares', faceValue: 10 }));
    const asha = ok<Holder>(await api.post('/api/v1/accounting/shareholders').send({ name: 'Asha Raman' }));
    const body = { kind: 'ISSUE', transferDate: today, shareTypeId: equity.id, toShareholderId: asha.id, shares: 10000, pricePerShare: 10 };
    const posting = await api.post('/api/v1/accounting/share-transfers').send({ ...body, accountId: cash });
    expect(posting.status).toBe(409);
    expect(messageOf(posting)).toMatch(/Activate the books first/);
    expect(ok<Entry>(await api.post('/api/v1/accounting/share-transfers').send(body)).posted).toBe(false);
    expect(await asSystem(() => prisma.glVoucher.count({ where: { companyId: ctx.companyId } }))).toBe(0);
    expect(ok<Balance>(await api.get('/api/v1/accounting/share-balance')).paidUp).toBe('100000.00');
  });
});
