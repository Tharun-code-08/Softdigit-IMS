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
  const gstSummary = { summary: jest.fn().mockResolvedValue({ net: { tax: 10 } }) } as any;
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

  it.each([
    ['product-sales', 'invoiceProductSales'],
    ['category-sales', 'invoiceProductSales'],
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
