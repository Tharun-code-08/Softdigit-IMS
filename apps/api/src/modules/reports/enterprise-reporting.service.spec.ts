import { BadRequestException } from '@nestjs/common';
import { EnterpriseReportingService } from './enterprise-reporting.service';

describe('EnterpriseReportingService', () => {
  const reports = {
    analyticsOverview: jest.fn().mockResolvedValue({ salesValue: 42 }),
    salesOrderSummary: jest.fn(),
    purchaseOrderSummary: jest.fn(),
    inventory: jest.fn(),
    customerAging: jest.fn(),
    shopSummary: jest.fn(),
    storeComparison: jest.fn().mockResolvedValue({ rows: [], valuation: [] }),
    invoiceProductSales: jest.fn().mockResolvedValue({ items: [], pagination: {} }),
    outstanding: jest.fn().mockResolvedValue([]),
    closingHistory: jest.fn().mockResolvedValue([]),
    consolidatedDashboard: jest.fn().mockResolvedValue({ currencyTotals: [] }),
    dailySales: jest.fn().mockResolvedValue([]),
  } as any;
  const gstSummary = { summary: jest.fn().mockResolvedValue({ net: { tax: 10 } }), defaultRange: jest.fn().mockResolvedValue({ from: '2026-11-05', to: '2026-12-04' }) } as any;
  const user = { companyId: 'company-1', shopIds: ['shop-1'] } as any;

  beforeEach(() => jest.clearAllMocks());

  it('dispatches an overview with date and shop filters', async () => {
    const service = new EnterpriseReportingService(reports, gstSummary);
    await expect(service.run(user, { type: 'overview', shop_id: 'shop-1', date_from: '2026-01-01' })).resolves.toEqual({
      type: 'overview', data: { salesValue: 42 },
    });
    expect(reports.analyticsOverview).toHaveBeenCalledWith(user, {
      shop_id: 'shop-1', date_from: '2026-01-01', date_to: undefined,
    });
  });

  it('rejects an unknown report type', async () => {
    const service = new EnterpriseReportingService(reports, gstSummary);
    await expect(service.run(user, { type: 'secret' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects cross-tenant selections before report execution', async () => {
    const service = new EnterpriseReportingService(reports, gstSummary);
    await expect(service.run({ ...user, tenantShopIds: ['shop-1'], role: 'OWNER' }, { type: 'overview', shop_ids: 'foreign-store' })).rejects.toThrow('authorized scope');
    expect(reports.analyticsOverview).not.toHaveBeenCalled();
  });

  it('narrows owner consolidation to selected authorized stores', async () => {
    const service = new EnterpriseReportingService(reports, gstSummary);
    await service.run({ ...user, tenantShopIds: ['shop-1', 'shop-2'], role: 'OWNER' }, { type: 'overview', shop_ids: 'shop-2' });
    expect(reports.analyticsOverview).toHaveBeenCalledWith(expect.objectContaining({ tenantShopIds: ['shop-2'] }), expect.anything());
  });

  it('uses the authorized selected stores for GST summary', async () => {
    const service = new EnterpriseReportingService(reports, gstSummary);
    await service.run({ ...user, tenantShopIds: ['shop-1', 'shop-2'], role: 'OWNER' }, {
      type: 'gst-summary', shop_ids: 'shop-2', date_from: '2026-01-01', date_to: '2026-01-31',
    });
    expect(gstSummary.summary).toHaveBeenCalledWith(expect.objectContaining({ tenantShopIds: ['shop-2'] }), '2026-01-01', '2026-01-31', undefined);
  });

  it("fills missing GST summary dates from the company's today, keeping a date that was given", async () => {
    const service = new EnterpriseReportingService(reports, gstSummary);
    await service.run(user, { type: 'gst-summary', date_from: '2026-11-20' });
    expect(gstSummary.defaultRange).toHaveBeenCalledWith(user);
    expect(gstSummary.summary).toHaveBeenCalledWith(user, '2026-11-20', '2026-12-04', undefined);
  });

  it.each([
    ['product-sales', 'invoiceProductSales'],
    ['category-sales', 'invoiceProductSales'],
    ['template-sales', 'invoiceProductSales'],
    ['store-comparison', 'storeComparison'],
    ['supplier-outstanding', 'outstanding'],
    ['cash-closing', 'closingHistory'],
  ] as const)('dispatches %s with the narrowed store selection', async (type, method) => {
    const service = new EnterpriseReportingService(reports, gstSummary);
    await service.run({ ...user, tenantShopIds: ['shop-1', 'shop-2'], role: 'OWNER' }, {
      type, shop_ids: 'shop-1', date_from: '2026-01-01', date_to: '2026-01-31', page: 2, limit: 25,
    });
    expect(reports[method]).toHaveBeenCalled();
  });

  it('pages and groups invoice product sales per selection', async () => {
    const service = new EnterpriseReportingService(reports, gstSummary);
    await service.run(user, { type: 'product-sales', page: 2, limit: 25 });
    expect(reports.invoiceProductSales).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ group_by: 'product', page: 2, limit: 25 }));
    await service.run(user, { type: 'category-sales', page: 1 });
    expect(reports.invoiceProductSales).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ group_by: 'category', page: 1, limit: undefined }));
  });
});

describe('EnterpriseReportingService export', () => {
  const owner = { companyId: 'company-1', role: 'OWNER', tenantShopIds: ['shop-1', 'shop-2'] } as any;
  const gst = { summary: jest.fn() } as any;

  it('exports every page of a paged report, not just the first', async () => {
    const page = (n: number, size: number) => Array.from({ length: size }, (_, i) => ({ day: `2026-11-${n}`, i }));
    const reports = { dailySales: jest.fn() } as any;
    reports.dailySales
      .mockResolvedValueOnce(page(1, 500))
      .mockResolvedValueOnce(page(2, 500))
      .mockResolvedValueOnce(page(3, 120));
    const result = await new EnterpriseReportingService(reports, gst).runForExport(owner, { type: 'daily-sales', date_from: '2026-11-01' });
    expect((result.data as any).rows).toHaveLength(1120);
    expect(result.truncated).toBe(false);
    expect(reports.dailySales).toHaveBeenCalledTimes(3);
    expect(reports.dailySales).toHaveBeenLastCalledWith(owner, expect.objectContaining({ page: 3, limit: 500, date_from: '2026-11-01' }));
  });

  it('pages by the reported total when a report clamps its page size', async () => {
    const reports = { purchaseOrderSummary: jest.fn() } as any;
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ poNumber: `PO-${i}` }));
    reports.purchaseOrderSummary
      .mockResolvedValueOnce({ kpis: { totalCount: 450 }, rows: rows(200), pagination: { page: 1, limit: 200, totalCount: 450 } })
      .mockResolvedValueOnce({ kpis: { totalCount: 450 }, rows: rows(200), pagination: { page: 2, limit: 200, totalCount: 450 } })
      .mockResolvedValueOnce({ kpis: { totalCount: 450 }, rows: rows(50), pagination: { page: 3, limit: 200, totalCount: 450 } });
    const result = await new EnterpriseReportingService(reports, gst).runForExport(owner, { type: 'purchasing' });
    expect((result.data as any).rows).toHaveLength(450);
    expect((result.data as any).kpis).toEqual({ totalCount: 450 });
    expect((result.data as any).pagination).toBeUndefined();
  });

  it('re-authorizes the store selection on every export page', async () => {
    const reports = { dailySales: jest.fn() } as any;
    await expect(
      new EnterpriseReportingService(reports, gst).runForExport(owner, { type: 'daily-sales', shop_ids: 'foreign-store' }),
    ).rejects.toThrow('authorized scope');
    expect(reports.dailySales).not.toHaveBeenCalled();
  });

  it('passes unpaged reports straight through', async () => {
    const reports = { lowStock: jest.fn().mockResolvedValue([{ product_code: 'A' }]) } as any;
    const result = await new EnterpriseReportingService(reports, gst).runForExport(owner, { type: 'low-stock' });
    expect(result).toEqual({ type: 'low-stock', data: { rows: [{ product_code: 'A' }] }, truncated: false });
    expect(reports.lowStock).toHaveBeenCalledTimes(1);
  });
});
