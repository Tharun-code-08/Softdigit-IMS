import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { accessibleShopIds, isShopScopedRole } from '../../common/utils/shop-scope';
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
  'template-sales',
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

/** Reports that page their rows server-side (each honours page/limit). */
const PAGED_REPORT_TYPES = new Set<EnterpriseReportType>([
  'daily-sales', 'sales-returns', 'purchase-returns', 'product-sales', 'category-sales', 'template-sales', 'product-performance',
  'customer-outstanding', 'supplier-outstanding', 'cash-closing', 'sales', 'purchasing', 'customers',
]);
/** Rows fetched per page for an export, and the most one export file holds. */
const EXPORT_PAGE_SIZE = 500;
export const EXPORT_MAX_ROWS = 20_000;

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
      const allowed = isShopScopedRole(user.role) ? accessibleShopIds(user) : user.tenantShopIds;
      if (!user.companyId || selected.length === 0 || selected.length > 100 || selected.some((id) => !allowed?.includes(id))) {
        throw new ForbiddenException('Selected stores are outside your authorized scope');
      }
      if (filters.shop_id && !selected.includes(filters.shop_id)) throw new ForbiddenException('Drill-down store is outside selection');
      // The selection narrows both sets: tenantShopIds for company-wide roles, accessibleShopIds for shop-scoped ones.
      user = { ...user, tenantShopIds: selected, accessibleShopIds: selected };
    }
    const common = { shop_id: filters.shop_id, date_from: filters.date_from, date_to: filters.date_to };
    switch (type) {
      case 'consolidated-dashboard':
        return { type, data: await this.reports.consolidatedDashboard(user, common) };
      case 'product-sales':
        return { type, data: await this.reports.invoiceProductSales(user, { ...common, group_by: 'product', page: filters.page, limit: filters.limit }) };
      case 'category-sales':
        return { type, data: await this.reports.invoiceProductSales(user, { ...common, group_by: 'category', page: filters.page, limit: filters.limit }) };
      case 'template-sales':
        // B3.2c: variants counted under their template.
        return { type, data: await this.reports.invoiceProductSales(user, { ...common, group_by: 'template', page: filters.page, limit: filters.limit }) };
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
        // Missing dates default to the 30 days up to the company's today, not the server's UTC date.
        const fallback = filters.date_from && filters.date_to ? null : await this.gstSummary.defaultRange(user);
        return {
          type,
          data: await this.gstSummary.summary(user, filters.date_from ?? fallback!.from, filters.date_to ?? fallback!.to, filters.shop_id),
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

  /**
   * The whole report for an export file, not just its first page: paged reports
   * are read page by page (each page authorized like any request) up to
   * EXPORT_MAX_ROWS, and `truncated` says when the cap cut it short.
   */
  async runForExport(
    user: RequestUser,
    filters: { type: string; shop_id?: string; shop_ids?: string; date_from?: string; date_to?: string },
  ) {
    const type = filters.type as EnterpriseReportType;
    if (!PAGED_REPORT_TYPES.has(type)) return { ...(await this.run(user, filters)), truncated: false };

    const first = await this.run(user, { ...filters, page: 1, limit: EXPORT_PAGE_SIZE });
    const data = (first.data ?? {}) as Record<string, unknown>;
    const key = Array.isArray(data.rows) ? 'rows' : Array.isArray(data.items) ? 'items' : null;
    if (!key) return { ...first, truncated: false };

    const rows = [...(data[key] as unknown[])];
    const pagination = data.pagination as { limit?: number; totalCount?: number } | undefined;
    // Some reports clamp the page size (200); page by what they actually returned.
    const pageSize = Number(pagination?.limit) || EXPORT_PAGE_SIZE;
    const total = Number.isFinite(Number(pagination?.totalCount)) ? Number(pagination?.totalCount) : undefined;
    let lastPage = rows.length;
    let page = 1;
    while (lastPage > 0 && rows.length < EXPORT_MAX_ROWS && (total !== undefined ? rows.length < total : lastPage >= pageSize)) {
      page += 1;
      const next = (await this.run(user, { ...filters, page, limit: EXPORT_PAGE_SIZE })).data as Record<string, unknown>;
      const more = Array.isArray(next?.[key]) ? (next[key] as unknown[]) : [];
      rows.push(...more);
      lastPage = more.length;
    }
    const truncated = rows.length > EXPORT_MAX_ROWS || (total !== undefined && total > EXPORT_MAX_ROWS);
    const { pagination: _pagination, ...rest } = data;
    return { ...first, data: { ...rest, [key]: rows.slice(0, EXPORT_MAX_ROWS) }, truncated };
  }
}
