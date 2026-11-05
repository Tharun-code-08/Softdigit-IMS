import { BadRequestException, Injectable } from '@nestjs/common';
import type { RequestUser } from '../../common/types/request-user';
import { ReportsService } from './reports.service';

export const ENTERPRISE_REPORT_TYPES = [
  'overview',
  'sales',
  'purchasing',
  'inventory',
  'customers',
  'shops',
] as const;
export type EnterpriseReportType = (typeof ENTERPRISE_REPORT_TYPES)[number];

@Injectable()
export class EnterpriseReportingService {
  constructor(private readonly reports: ReportsService) {}

  async run(
    user: RequestUser,
    filters: { type: string; shop_id?: string; date_from?: string; date_to?: string; page?: number; limit?: number },
  ) {
    const type = filters.type as EnterpriseReportType;
    if (!ENTERPRISE_REPORT_TYPES.includes(type)) {
      throw new BadRequestException(`Unsupported enterprise report: ${filters.type}`);
    }
    const common = { shop_id: filters.shop_id, date_from: filters.date_from, date_to: filters.date_to };
    switch (type) {
      case 'overview':
        return { type, data: await this.reports.analyticsOverview(user, common) };
      case 'sales':
        return { type, data: await this.reports.salesOrderSummary(user, { ...common, page: filters.page, limit: filters.limit }) };
      case 'purchasing':
        return { type, data: await this.reports.purchaseOrderSummary(user, { ...common, page: filters.page, limit: filters.limit }) };
      case 'inventory':
        return { type, data: await this.reports.inventory(user, { shop_id: filters.shop_id }) };
      case 'customers':
        return { type, data: await this.reports.customerAging(user, { shop_id: filters.shop_id, page: filters.page, limit: filters.limit }) };
      case 'shops':
        return { type, data: await this.reports.shopSummary(user, common) };
    }
  }
}
