import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { ExchangeRatesService } from '../src/modules/accounting/fx/exchange-rates.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Rates = {
  baseCurrency: string;
  staleRateDays: number;
  allowStaleRates: boolean;
  latest: { currency: string; rateDate: string; rate: string; ageDays: number; stale: boolean }[];
  rows: { id: string; currency: string; rateDate: string; rate: string; source: string }[];
};
type Lookup = { rate: string | null; rateDate: string | null; ageDays: number | null; stale: boolean; usable: boolean; message: string | null };

const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/**
 * Company exchange rates (accounting roadmap slice 6.1a): rates entered, replaced and pasted in bulk, checked as they
 * are written; each currency's latest rate and its age; the rate a document on a day would use; the stale-rate guard
 * refusing an old rate until a fresher one is entered, stale rates are allowed, or the stale days are raised.
 */
describe('Exchange rates (e2e)', () => {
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

  it('keeps exchange rates and refuses a stale one until a fresher one is entered or allowed', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    await activateBooks(app, ctx);

    const currencies = ok<{ code: string; decimals: number }[]>(await api.get('/api/v1/accounting/currencies'));
    expect(currencies.find((c) => c.code === 'USD')).toMatchObject({ decimals: 2 });
    expect(currencies.find((c) => c.code === 'JPY')).toMatchObject({ decimals: 0 });
    expect(currencies.find((c) => c.code === 'KWD')).toMatchObject({ decimals: 3 });

    const R = '/api/v1/accounting/exchange-rates';
    const enter = (body: Record<string, unknown>) => api.post(R).send(body);
    ok(await enter({ currency: 'usd', rateDate: today, rate: 83.25 }));
    // The same currency and day: replaced, not added.
    expect(ok<{ rate: string }>(await enter({ currency: 'USD', rateDate: today, rate: 83.3 })).rate).toBe('83.3');
    ok(await enter({ currency: 'USD', rateDate: shift(today, -6), rate: 82.9 }));
    ok(await enter({ currency: 'EUR', rateDate: shift(today, -2), rate: 90.1 }));
    ok(await enter({ currency: 'JPY', rateDate: today, rate: 0.5512 }));
    const refused = async (body: Record<string, unknown>, pattern: RegExp) => {
      const res = await enter(body);
      expect(res.status).toBe(400);
      expect(messageOf(res)).toMatch(pattern);
    };
    await refused({ currency: 'INR', rateDate: today, rate: 1 }, /base currency/);
    await refused({ currency: 'XYZ', rateDate: today, rate: 1 }, /not a currency the books know/);
    await refused({ currency: 'USD', rateDate: shift(today, 1), rate: 83 }, /after today/);
    expect((await enter({ currency: 'USD', rateDate: today, rate: 0 })).status).toBe(400);

    let rates = ok<Rates>(await api.get(R));
    expect(rates).toMatchObject({ baseCurrency: 'INR', staleRateDays: 3, allowStaleRates: false });
    expect(rates.latest).toEqual([
      { currency: 'EUR', rateDate: shift(today, -2), rate: '90.1', ageDays: 2, stale: false },
      { currency: 'JPY', rateDate: today, rate: '0.5512', ageDays: 0, stale: false },
      { currency: 'USD', rateDate: today, rate: '83.3', ageDays: 0, stale: false },
    ]);
    expect(ok<Rates>(await api.get(`${R}?currency=USD`)).rows.map((r) => [r.rateDate, r.rate])).toEqual([
      [today, '83.3'],
      [shift(today, -6), '82.9'],
    ]);

    // Pasted in bulk: all checked first; one bad row saves none.
    const bad = await api.post(`${R}/bulk`).send({ rates: [{ currency: 'GBP', rateDate: today, rate: 105.5 }, { currency: 'INR', rateDate: today, rate: 1 }] });
    expect(bad.status).toBe(400);
    expect(messageOf(bad)).toMatch(/Row 2: INR is the base currency/);
    expect(ok<Rates>(await api.get(R)).latest.map((l) => l.currency)).not.toContain('GBP');
    expect(ok(await api.post(`${R}/bulk`).send({ rates: [{ currency: 'GBP', rateDate: today, rate: 105.5 }, { currency: 'AED', rateDate: today, rate: 22.7 }] }))).toEqual({ saved: 2 });
    expect(ok<Rates>(await api.get(`${R}?currency=GBP`)).rows[0]).toMatchObject({ rate: '105.5', source: 'IMPORT' });

    // The rate a document on a day would use: the latest on or before it, stale past three days.
    const lookup = async (currency: string, date: string) => ok<Lookup>(await api.get(`${R}/lookup?currency=${currency}&date=${date}`));
    expect(await lookup('USD', today)).toMatchObject({ rate: '83.3', ageDays: 0, stale: false, usable: true });
    expect(await lookup('USD', shift(today, -3))).toMatchObject({ rate: '82.9', rateDate: shift(today, -6), ageDays: 3, stale: false, usable: true });
    const stale = await lookup('USD', shift(today, -1));
    expect(stale).toMatchObject({ rate: '82.9', ageDays: 5, stale: true, usable: false });
    expect(stale.message).toMatch(/5 days before/);
    expect(await lookup('CHF', today)).toMatchObject({ rate: null, usable: false, message: expect.stringMatching(/No CHF rate/) });
    expect(await lookup('INR', today)).toMatchObject({ rate: '1', usable: true });

    // The guard documents use: refused when stale, until stale rates are allowed or the stale days are raised.
    const service = app.get(ExchangeRatesService);
    await expect(service.rateFor(prisma, ctx.companyId, 'USD', day(shift(today, -1)))).rejects.toThrow(/enter a rate for/);
    await expect(service.rateFor(prisma, ctx.companyId, 'CHF', day(today))).rejects.toThrow(/no CHF exchange rate/);
    expect((await service.rateFor(prisma, ctx.companyId, 'INR', day(today))).rate.toString()).toBe('1');
    ok(await api.patch('/api/v1/accounting/settings').send({ allowStaleRates: true }));
    expect(await service.rateFor(prisma, ctx.companyId, 'USD', day(shift(today, -1)))).toMatchObject({ stale: true, ageDays: 5 });
    ok(await api.patch('/api/v1/accounting/settings').send({ allowStaleRates: false, staleRateDays: 7 }));
    const fresh = await service.rateFor(prisma, ctx.companyId, 'USD', day(shift(today, -1)));
    expect([fresh.rate.toString(), fresh.stale]).toEqual(['82.9', false]);

    // Deleting a rate: the next older one is used instead.
    rates = ok<Rates>(await api.get(`${R}?currency=USD`));
    ok(await api.delete(`${R}/${rates.rows[0].id}`));
    expect(await lookup('USD', today)).toMatchObject({ rate: '82.9', ageDays: 6, stale: false });
  });
});
