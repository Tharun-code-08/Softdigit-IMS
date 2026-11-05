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
  } as any;
  const user = { companyId: 'company-1', shopIds: ['shop-1'] } as any;

  beforeEach(() => jest.clearAllMocks());

  it('dispatches an overview with date and shop filters', async () => {
    const service = new EnterpriseReportingService(reports);
    await expect(service.run(user, { type: 'overview', shop_id: 'shop-1', date_from: '2026-01-01' })).resolves.toEqual({
      type: 'overview', data: { salesValue: 42 },
    });
    expect(reports.analyticsOverview).toHaveBeenCalledWith(user, {
      shop_id: 'shop-1', date_from: '2026-01-01', date_to: undefined,
    });
  });

  it('rejects an unknown report type', async () => {
    const service = new EnterpriseReportingService(reports);
    await expect(service.run(user, { type: 'secret' })).rejects.toBeInstanceOf(BadRequestException);
  });
});
