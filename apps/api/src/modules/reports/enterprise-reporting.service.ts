import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { isShopScopedRole } from '../../common/utils/shop-scope';
import type { RequestUser } from '../../common/types/request-user';
import { ReportsService } from './reports.service';
import { GstSummaryService } from './gst-summary.service';

export const ENTERPRISE_REPORT_TYPES = [
  'overview',
  'consolidated-dashboard',
  'daily-sales',
  'sales-returns',
  'purchase-returns',
  'product-performance',
  'product-sales',
  'category-sales',
  'stock-movement',
  'low-stock',
  'store-comparison',
  'gst-summary',
  'customer-outstanding',
  'supplier-outstanding',
  'cash-closing',
  'sales',
  'purchasing',
  'inventory',
  'customers',
  'shops',
] as const;
export type EnterpriseReportType = (typeof ENTERPRISE_REPORT_TYPES)[number];

@Injectable()
export class EnterpriseReportingService {
  constructor(
    private readonly reports: ReportsService,
    private readonly gstSummary: GstSummaryService,
  ) {}

  async run(
    user: RequestUser,
    filters: { type: string; shop_id?: string; shop_ids?: string; date_from?: string; date_to?: string; page?: number; limit?: number },
  ) {
    const type = filters.type as EnterpriseReportType;
    if (!ENTERPRISE_REPORT_TYPES.includes(type)) {
      throw new BadRequestException(`Unsupported enterprise report: ${filters.type}`);
    }
    if (filters.shop_ids) {
      const selected = [...new Set(filters.shop_ids.split(',').map((id) => id.trim()).filter(Boolean))];
      const allowed = isShopScopedRole(user.role) ? [user.shopId].filter(Boolean) : user.tenantShopIds;
      if (!user.companyId || selected.length === 0 || selected.length > 100 || selected.some((id) => !allowed?.includes(id))) {
        throw new ForbiddenException('Selected stores are outside your authorized scope');
      }
      if (filters.shop_id && !selected.includes(filters.shop_id)) throw new ForbiddenException('Drill-down store is outside selection');
      user = { ...user, tenantShopIds: selected };
    }
    const common = { shop_id: filters.shop_id, date_from: filters.date_from, date_to: filters.date_to };
    switch (type) {
      case 'consolidated-dashboard':
        return { type, data: await this.reports.consolidatedDashboard(user, common) };
      case 'product-sales':
        return { type, data: await this.reports.invoiceProductSales(user, { ...common, group_by: 'product', page: filters.page, limit: filters.limit }) };
      case 'category-sales':
        return { type, data: await this.reports.invoiceProductSales(user, { ...common, group_by: 'category', page: filters.page, limit: filters.limit }) };
      case 'sales-returns':
      case 'purchase-returns':
        return { type, data: { rows: await this.reports.returnsReport(user, type === 'sales-returns' ? 'sales' : 'purchase', { ...common, page: filters.page, limit: filters.limit }) } };
      case 'store-comparison':
        return { type, data: { rows: await this.reports.storeComparison(user, common) } };
      case 'product-performance':
        return { type, data: await this.reports.productProfitability(user, { ...common, page: filters.page, limit: filters.limit }) };
      case 'stock-movement':
        return { type, data: { rows: await this.reports.stockLedger(user, undefined, filters.date_from, filters.date_to, filters.shop_id) } };
      case 'low-stock':
        return { type, data: { rows: await this.reports.lowStock(user, filters.shop_id) } };
      case 'customer-outstanding':
      case 'supplier-outstanding':
        return { type, data: { rows: await this.reports.outstanding(user, type === 'customer-outstanding' ? 'customer' : 'supplier', filters.shop_id, filters.page, filters.limit) } };
      case 'cash-closing':
        return { type, data: { rows: await this.reports.closingHistory(user, { ...common, page: filters.page, limit: filters.limit }) } };
      case 'daily-sales':
        return { type, data: { rows: await this.reports.dailySales(user, { ...common, page: filters.page, limit: filters.limit }) } };
      case 'gst-summary': {
        const today = new Date().toISOString().slice(0, 10);
        const thirtyDaysAgo = new Date(Date.now() - 29 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        return {
          type,
          data: await this.gstSummary.summary(user, filters.date_from ?? thirtyDaysAgo, filters.date_to ?? today, filters.shop_id),
        };
      }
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
    throw new BadRequestException(`Unsupported enterprise report: ${filters.type}`);
  }
}
