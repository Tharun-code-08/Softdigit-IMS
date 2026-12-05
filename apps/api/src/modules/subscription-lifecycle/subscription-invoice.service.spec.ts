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
