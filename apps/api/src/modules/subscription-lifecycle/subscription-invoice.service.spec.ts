import { SubscriptionInvoiceService } from './subscription-invoice.service';

describe('SubscriptionInvoiceService.nextInvoiceNumber', () => {
  const service = new SubscriptionInvoiceService({} as never);

  it('takes the number from the month counter with one atomic upsert and pads it', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ last_seq: 723 }]);
    const number = await service.nextInvoiceNumber(new Date(2026, 11, 5), { $queryRaw: queryRaw } as never);
    expect(number).toBe('SINV-202612-00723');
    expect(queryRaw).toHaveBeenCalledTimes(1);
    const [strings, prefix] = queryRaw.mock.calls[0] as [TemplateStringsArray, string];
    const sql = strings.join('?');
    expect(prefix).toBe('SINV-202612-');
    // Never derived from reading invoices (row-level security would hide other tenants' numbers).
    expect(sql).toContain('INSERT INTO subscription_invoice_counters');
    expect(sql).toContain('ON CONFLICT (prefix) DO UPDATE SET last_seq = subscription_invoice_counters.last_seq + 1');
    expect(sql).not.toContain('subscription_invoices ');
  });

  it('starts a new month at 1 and handles a bigint from the driver', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ last_seq: BigInt(1) }]);
    expect(await service.nextInvoiceNumber(new Date(2027, 0, 1), { $queryRaw: queryRaw } as never)).toBe('SINV-202701-00001');
  });
});

describe('invoice numbers per financial year and for credit notes', () => {
  const service = new SubscriptionInvoiceService({} as never);
  const next = async (issuedAt: Date, kind: 'INVOICE' | 'CREDIT_NOTE', numbering: string | undefined, seq = 123) => {
    const previous = process.env.SUBSCRIPTION_INVOICE_NUMBERING;
    if (numbering === undefined) delete process.env.SUBSCRIPTION_INVOICE_NUMBERING;
    else process.env.SUBSCRIPTION_INVOICE_NUMBERING = numbering;
    try {
      const queryRaw = jest.fn().mockResolvedValue([{ last_seq: seq }]);
      const number = await service.nextInvoiceNumber(issuedAt, { $queryRaw: queryRaw } as never, kind);
      return { number, prefix: (queryRaw.mock.calls[0] as [unknown, string])[1] };
    } finally {
      if (previous === undefined) delete process.env.SUBSCRIPTION_INVOICE_NUMBERING;
      else process.env.SUBSCRIPTION_INVOICE_NUMBERING = previous;
    }
  };

  it('uses one series per April to March year and stays within 16 characters', async () => {
    const march = await next(new Date('2027-03-31T10:00:00Z'), 'INVOICE', 'fy');
    const april = await next(new Date('2027-04-01T10:00:00Z'), 'INVOICE', 'fy', 1);
    expect(march.number).toBe('SDI/26-27/000123');
    expect(april.number).toBe('SDI/27-28/000001');
    expect(march.number).toHaveLength(16);
    expect(march.prefix).not.toBe(april.prefix);
  });

  it('counts a date after 18:30 UTC on 31 March as 1 April in India', async () => {
    expect((await next(new Date('2027-03-31T19:00:00Z'), 'INVOICE', 'fy', 7)).number).toBe('SDI/27-28/000007');
  });

  it('gives credit notes their own series', async () => {
    expect((await next(new Date('2027-05-02T00:00:00Z'), 'CREDIT_NOTE', 'fy', 4)).number).toBe('SCN/27-28/000004');
    expect((await next(new Date(2027, 4, 2), 'CREDIT_NOTE', undefined, 4)).number).toBe('SCN-202705-00004');
  });

  it('keeps the old format unless the financial-year series is chosen', async () => {
    expect((await next(new Date(2027, 4, 2), 'INVOICE', undefined, 9)).number).toBe('SINV-202705-00009');
    expect((await next(new Date(2027, 4, 2), 'INVOICE', 'legacy', 9)).number).toBe('SINV-202705-00009');
  });
});

describe('SubscriptionInvoiceService.createInvoice GST', () => {
  function setup() {
    const created: Record<string, unknown>[] = [];
    const tx = {
      $executeRaw: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([{ last_seq: 1 }]),
      subscriptionPayment: { findUnique: jest.fn().mockResolvedValue(null), update: jest.fn() },
      subscriptionInvoice: { create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => { created.push(data); return { id: 'i1', ...data }; }), findFirst: jest.fn() },
    };
    const prisma = { $transaction: (work: (t: typeof tx) => unknown) => work(tx), $queryRaw: tx.$queryRaw };
    return { service: new SubscriptionInvoiceService(prisma as never), created };
  }
  const base = { companyId: 'c1', plan: 'PRO' as const, billingCycle: 'YEARLY' as const, amountPaise: 3_000_000, taxPaise: 540_000, gstPercent: 18, issuedAt: new Date('2027-06-01T00:00:00Z') };
  const withSeller = async (state: string | undefined, run: () => Promise<void>) => {
    const saved = { s: process.env.PLATFORM_STATE_CODE, g: process.env.PLATFORM_GSTIN };
    if (state === undefined) delete process.env.PLATFORM_STATE_CODE; else process.env.PLATFORM_STATE_CODE = state;
    try { await run(); } finally {
      if (saved.s === undefined) delete process.env.PLATFORM_STATE_CODE; else process.env.PLATFORM_STATE_CODE = saved.s;
      if (saved.g === undefined) delete process.env.PLATFORM_GSTIN; else process.env.PLATFORM_GSTIN = saved.g;
    }
  };

  it('splits the tax into CGST and SGST for a buyer in the seller\'s state', async () => {
    await withSeller('29', async () => {
      const { service, created } = setup();
      await service.createInvoice({ ...base, billingAddress: { companyName: 'Acme', stateCode: '29' } });
      expect(created[0]).toMatchObject({ amountPaise: 3_000_000, taxPaise: 540_000, totalPaise: 3_540_000, cgstPaise: 270_000, sgstPaise: 270_000, igstPaise: 0, gstPercent: 18, placeOfSupply: '29' });
    });
  });

  it('charges IGST, for the same total, to a buyer in another state', async () => {
    await withSeller('29', async () => {
      const { service, created } = setup();
      await service.createInvoice({ ...base, billingAddress: { companyName: 'Acme', stateCode: '27' } });
      expect(created[0]).toMatchObject({ totalPaise: 3_540_000, cgstPaise: 0, sgstPaise: 0, igstPaise: 540_000, placeOfSupply: '27' });
    });
  });

  it('records the period and issues an invoice with no tax as before', async () => {
    await withSeller(undefined, async () => {
      const { service, created } = setup();
      const periodStartsAt = new Date('2027-06-01T00:00:00Z');
      const periodEndsAt = new Date('2028-06-01T00:00:00Z');
      await service.createInvoice({ companyId: 'c1', plan: 'PRO', billingCycle: 'MONTHLY', amountPaise: 39_900, periodStartsAt, periodEndsAt });
      expect(created[0]).toMatchObject({ amountPaise: 39_900, taxPaise: 0, totalPaise: 39_900, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, gstPercent: 0, periodStartsAt, periodEndsAt });
    });
  });
});

describe('SubscriptionInvoiceService.createCreditNote', () => {
  const original = {
    id: 'i1', companyId: 'c1', plan: 'PRO', billingCycle: 'YEARLY', amountPaise: 3_000_000, taxPaise: 540_000, totalPaise: 3_540_000,
    gstNumber: null, billingAddressSnapshot: { companyName: 'Acme', stateCode: '29' }, gstPercent: 18, placeOfSupply: '29', sacCode: '998431', sellerGstin: null,
    periodStartsAt: new Date('2027-06-01'), periodEndsAt: new Date('2028-06-01'),
  };
  function setup(alreadyCredited: number) {
    const created: Record<string, unknown>[] = [];
    const tx = {
      $executeRaw: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([{ last_seq: 4 }]),
      subscriptionInvoice: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { totalPaise: alreadyCredited } }),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => { created.push(data); return { id: 'cn1', ...data }; }),
      },
    };
    return { service: new SubscriptionInvoiceService({ $transaction: (work: (t: typeof tx) => unknown) => work(tx) } as never), created };
  }

  it('issues a credit note in its own series that points at the invoice and keeps its GST split', async () => {
    const { service, created } = setup(0);
    await service.createCreditNote({ original: original as never, amountPaise: 1_500_000, taxPaise: 270_000, issuedAt: new Date(2027, 5, 10) });
    expect(created[0]).toMatchObject({
      invoiceNumber: 'SCN-202706-00004', documentType: 'CREDIT_NOTE', relatedInvoiceId: 'i1', amountPaise: 1_500_000, taxPaise: 270_000, totalPaise: 1_770_000,
      gstPercent: 18, placeOfSupply: '29', sacCode: '998431',
    });
    const cgst = created[0].cgstPaise as number;
    const sgst = created[0].sgstPaise as number;
    expect(cgst + sgst + (created[0].igstPaise as number)).toBe(270_000);
  });

  it('refuses credit notes that add up to more than the invoice', async () => {
    const { service, created } = setup(3_000_000);
    await expect(service.createCreditNote({ original: original as never, amountPaise: 500_000, taxPaise: 90_000 })).rejects.toThrow('more than the invoice');
    expect(created).toHaveLength(0);
  });

  it('refuses an empty credit note', async () => {
    const { service } = setup(0);
    await expect(service.createCreditNote({ original: original as never, amountPaise: 0, taxPaise: 0 })).rejects.toThrow('Nothing to credit');
  });
});
