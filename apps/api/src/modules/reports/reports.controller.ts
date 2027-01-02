import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Prisma } from '@prisma/client';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CreateSavedFilterDto } from './dto/create-saved-filter.dto';
import { ReportsService } from './reports.service';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { EnterpriseReportingService } from './enterprise-reporting.service';
import { GstSummaryService } from './gst-summary.service';
import { normalizeExportPayload, toCsv, toExcel, toPdf } from './report-export';
import { RequiresPlanFeature } from '../billing/decorators/requires-plan-feature.decorator';

/**
 * Paging only when `page` is sent; older callers (phone app, desktop, API keys) keep getting the plain
 * array. `q` (search) works either way, so a download matches the list on screen.
 */
function paging(page?: string, limit?: string, q?: string) {
  if (!page && !q) return undefined;
  return { page: page ? Number(page) || 1 : undefined, limit: limit ? Number(limit) : undefined, q };
}

/** Writes rows as a CSV (default), Excel or PDF download; flags a file cut at the row cap. */
async function sendReportFile(
  response: Response,
  name: string,
  format: string | undefined,
  result: { rows: Record<string, unknown>[]; truncated: boolean },
) {
  const stamp = new Date().toISOString().slice(0, 10);
  const data = { rows: result.rows };
  if (result.truncated) response.setHeader('X-Export-Truncated', 'true');
  if (format === 'excel') {
    response.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${name}-${stamp}.xls"`);
    return response.send(toExcel(data, name));
  }
  if (format === 'pdf') {
    const buffer = await toPdf(data, name);
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('Content-Disposition', `attachment; filename="${name}-${stamp}.pdf"`);
    return response.send(buffer);
  }
  response.setHeader('Content-Type', 'text/csv; charset=utf-8');
  response.setHeader('Content-Disposition', `attachment; filename="${name}-${stamp}.csv"`);
  return response.send(toCsv(data));
}

@ApiTags('reports')
@ApiBearerAuth()
@RequiresModule('reports')
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly enterprise: EnterpriseReportingService,
    private readonly gst: GstSummaryService,
  ) {}

  // Plus only, reading included: the report is the feature.
  @RequiresPlanFeature('enterprise_reports', { reads: true })
  @RequirePermission('report:view')
  @Get('enterprise')
  enterpriseReport(
    @CurrentUser() user: RequestUser,
    @Query('type') type = 'overview',
    @Query('shop_id') shopId?: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('shop_ids') shopIds?: string,
  ) {
    return this.enterprise.run(user, {
      type,
      shop_ids: shopIds,
      shop_id: shopId,
      date_from: dateFrom,
      date_to: dateTo,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  /** Downloading a report is its own permission (report:export), on top of viewing it. */
  // Plus only, reading included: the report is the feature.
  @RequiresPlanFeature('enterprise_reports', { reads: true })
  @RequirePermission('report:view', 'report:export')
  @Get('enterprise/export')
  async enterpriseExport(
    @CurrentUser() user: RequestUser,
    @Query('type') type = 'overview',
    @Query('shop_id') shopId?: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
    @Query('shop_ids') shopIds?: string,
    @Query('format') format?: string,
    @Res() response?: Response,
  ) {
    const requested = format === 'excel' || format === 'pdf' || format === 'csv' ? format : 'csv';
    // Every page of the report, not just the first 50 rows the page shows.
    const result = await this.enterprise.runForExport(user, { type, shop_id: shopId, shop_ids: shopIds, date_from: dateFrom, date_to: dateTo });
    if (!result) throw new BadRequestException(`Unsupported enterprise report: ${type}`);
    if (!response) throw new Error('Response handle unavailable');
    const data = normalizeExportPayload(result.data);
    const stamp = new Date().toISOString().slice(0, 10);
    // Tells the client the file stopped at the export row cap.
    if (result.truncated) response.setHeader('X-Export-Truncated', 'true');
    if (requested === 'excel') {
      response.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
      response.setHeader('Content-Disposition', `attachment; filename="${type}-${stamp}.xls"`);
      return response.send(toExcel(data, type));
    }
    if (requested === 'pdf') {
      const buffer = await toPdf(data, type);
      response.setHeader('Content-Type', 'application/pdf');
      response.setHeader('Content-Disposition', `attachment; filename="${type}-${stamp}.pdf"`);
      return response.send(buffer);
    }
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${type}-${stamp}.csv"`);
    return response.send(toCsv(data));
  }

  @RequirePermission('report:view')
  @Get('analytics/overview')
  overview(
    @CurrentUser() user: RequestUser,
    @Query('shop_id') shopId?: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
  ) {
    return this.reports.analyticsOverview(user, {
      shop_id: shopId,
      date_from: dateFrom,
      date_to: dateTo,
    });
  }

  @RequirePermission('report:view')
  @Get('po-summary')
  poSummary(
    @CurrentUser() user: RequestUser,
    @Query('shop_id') shopId?: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
    @Query('po_number') poNumber?: string,
    @Query('supplier') supplier?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.reports.purchaseOrderSummary(user, {
      shop_id: shopId,
      date_from: dateFrom,
      date_to: dateTo,
      po_number: poNumber,
      supplier,
      status,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @RequirePermission('report:view')
  @Get('sales-summary')
  salesSummary(
    @CurrentUser() user: RequestUser,
    @Query('shop_id') shopId?: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
    @Query('order_number') orderNumber?: string,
    @Query('customer') customer?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.reports.salesOrderSummary(user, {
      shop_id: shopId,
      date_from: dateFrom,
      date_to: dateTo,
      order_number: orderNumber,
      customer,
      status,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  /** Every purchase order the filters match, as a file (report:export on top of report:view). */
  @RequirePermission('report:view', 'report:export')
  @Get('po-summary/export')
  async poSummaryExport(
    @CurrentUser() user: RequestUser,
    @Res() response: Response,
    @Query('shop_id') shopId?: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
    @Query('po_number') poNumber?: string,
    @Query('supplier') supplier?: string,
    @Query('status') status?: string,
    @Query('format') format?: string,
  ) {
    const result = await this.reports.purchaseOrderExport(user, {
      shop_id: shopId,
      date_from: dateFrom,
      date_to: dateTo,
      po_number: poNumber,
      supplier,
      status,
    });
    return sendReportFile(response, 'po-report', format, result);
  }

  /** Every sales order the filters match, as a file (report:export on top of report:view). */
  @RequirePermission('report:view', 'report:export')
  @Get('sales-summary/export')
  async salesSummaryExport(
    @CurrentUser() user: RequestUser,
    @Res() response: Response,
    @Query('shop_id') shopId?: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
    @Query('order_number') orderNumber?: string,
    @Query('customer') customer?: string,
    @Query('status') status?: string,
    @Query('format') format?: string,
  ) {
    const result = await this.reports.salesOrderExport(user, {
      shop_id: shopId,
      date_from: dateFrom,
      date_to: dateTo,
      order_number: orderNumber,
      customer,
      status,
    });
    return sendReportFile(response, 'sales-report', format, result);
  }

  @RequireAnyPermission('report:view', 'stock:read')
  @Get('inventory')
  inventory(
    @CurrentUser() user: RequestUser,
    @Query('shop_id') shopId?: string,
    @Query('category') category?: string,
    @Query('low_stock_only') low?: string,
  ) {
    return this.reports.inventory(user, {
      shop_id: shopId,
      category,
      low_stock_only: low === 'true',
    });
  }

  @RequireAnyPermission('report:view', 'stock:read')
  @Get('low-stock')
  lowStock(
    @CurrentUser() user: RequestUser,
    @Query('shop_id') shopId?: string,
    @Query('category') category?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('q') q?: string,
  ) {
    return this.reports.lowStock(user, shopId, category, paging(page, limit, q));
  }

  /** What is there, on the way and needed of one product, in each shop that keeps it. */
  @RequireAnyPermission('report:view', 'stock:read')
  @Get('low-stock/:productId')
  lowStockOf(@CurrentUser() user: RequestUser, @Param('productId', ParseUUIDPipe) productId: string, @Query('shop_id') shopId?: string) {
    return this.reports.lowStockOf(user, productId, shopId);
  }

  @RequirePermission('report:view')
  @Get('dead-stock')
  deadStock(
    @CurrentUser() user: RequestUser,
    @Query('shop_id') shopId?: string,
    @Query('category') category?: string,
    @Query('supplier') supplier?: string,
    @Query('days_unsold') daysUnsold?: string,
    @Query('sort_by') sortBy?: 'stockValue' | 'daysUnsold',
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const days = daysUnsold ? Number(daysUnsold) : 90;
    return this.reports.deadStock(user, {
      shop_id: shopId,
      category,
      supplier,
      days_unsold: days,
      sort_by: sortBy,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @RequirePermission('report:view')
  @Get('reorder-intelligence')
  reorderIntelligence(
    @CurrentUser() user: RequestUser,
    @Query('shop_id') shopId: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
    @Query('category') category?: string,
    @Query('stock_status') stockStatus?: 'IN_STOCK' | 'BELOW_MIN' | 'OVERSTOCK',
    @Query('sort_by') sortBy?: 'urgency' | 'daysLeft' | 'avgSalesPerDay',
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.reports.reorderIntelligence(user, {
      shop_id: shopId,
      date_from: dateFrom,
      date_to: dateTo,
      category,
      stock_status: stockStatus,
      sort_by: sortBy,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
      with_orders: true,
    });
  }

  @RequirePermission('report:view')
  @Get('customer-aging')
  customerAging(
    @CurrentUser() user: RequestUser,
    @Query('shop_id') shopId?: string,
    @Query('show_overdue_only') showOverdueOnly?: string,
    @Query('customer_name') customerName?: string,
    @Query('sort_by') sortBy?: 'totalOutstanding' | 'overdueAmount' | 'riskScore',
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.reports.customerAging(user, {
      shop_id: shopId,
      show_overdue_only: showOverdueOnly === 'true',
      customer_name: customerName,
      sort_by: sortBy,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @RequirePermission('report:view')
  @Get('product-profitability')
  productProfitability(
    @CurrentUser() user: RequestUser,
    @Query('shop_id') shopId?: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
    @Query('category') category?: string,
    @Query('show_loss_only') showLossOnly?: string,
    @Query('sort_by') sortBy?: 'profit' | 'margin' | 'revenue',
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.reports.productProfitability(user, {
      shop_id: shopId,
      date_from: dateFrom,
      date_to: dateTo,
      category,
      show_loss_only: showLossOnly === 'true',
      sort_by: sortBy,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @RequirePermission('report:view')
  @Get('action-center')
  actionCenter(
    @CurrentUser() user: RequestUser,
    @Query('shop_id') shopId?: string,
  ) {
    return this.reports.actionCenter(user, {
      shop_id: shopId,
    });
  }

  @RequirePermission('report:view')
  @Get('fast-moving')
  fastMoving(
    @CurrentUser() user: RequestUser,
    @Query('shop_id') shopId?: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
    @Query('limit') limit?: string,
  ) {
    return this.reports.fastMoving(user, {
      shop_id: shopId,
      date_from: dateFrom,
      date_to: dateTo,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @RequirePermission('report:view')
  @Get('damaged-stock')
  damaged(@CurrentUser() user: RequestUser, @Query('shop_id') shopId?: string) {
    return this.reports.damagedRegister(user, shopId);
  }

  @RequirePermission('report:view')
  @Get('gr-register')
  gr(
    @CurrentUser() user: RequestUser,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
    @Query('shop_id') shopId?: string,
    @Query('gr_number') grNumber?: string,
    @Query('status') status?: string,
    @Query('product_id') productId?: string,
    @Query('category') category?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('q') q?: string,
  ) {
    return this.reports.grRegister(user, {
      date_from: dateFrom,
      date_to: dateTo,
      shop_id: shopId,
      gr_number: grNumber,
      status,
      product_id: productId,
      category,
    }, paging(page, limit, q));
  }

  @RequirePermission('report:view')
  @Get('gi-register')
  gi(
    @CurrentUser() user: RequestUser,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
    @Query('shop_id') shopId?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('q') q?: string,
    @Query('reason') reason?: string,
  ) {
    return this.reports.giRegister(user, dateFrom, dateTo, shopId, { ...paging(page, limit, q), reason });
  }

  @RequirePermission('report:view')
  @Get('gst-summary')
  gstSummary(
    @CurrentUser() user: RequestUser,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('shop_id') shopId?: string,
  ) {
    return this.gst.summary(user, from, to, shopId);
  }

  /** Items sold on sales invoices in a date range, one row per line (Stock page download; one product's sales report). */
  @RequirePermission('report:view')
  @Get('sold-items')
  soldItems(
    @CurrentUser() user: RequestUser,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
    @Query('shop_id') shopId?: string,
    @Query('product_id') productId?: string,
  ) {
    return this.reports.soldItems(user, dateFrom, dateTo, shopId, productId);
  }

  @RequirePermission('report:view')
  @Get('stock-ledger')
  ledger(
    @CurrentUser() user: RequestUser,
    @Query('product_id') productId?: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
    @Query('shop_id') shopId?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('q') q?: string,
    @Query('all_shops') allShops?: string,
  ) {
    return this.reports.stockLedger(user, productId, dateFrom, dateTo, shopId, paging(page, limit, q), allShops === 'true', true);
  }

  @RequirePermission('report:view')
  @Get('shop-summary')
  shopSummary(
    @CurrentUser() user: RequestUser,
    @Query('shop_id') shopId?: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
  ) {
    return this.reports.shopSummary(user, { shop_id: shopId, date_from: dateFrom, date_to: dateTo });
  }

  @RequirePermission('report:view')
  @Get('executive-summary')
  executiveSummary(
    @CurrentUser() user: RequestUser,
    @Query('shop_id') shopId?: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
  ) {
    return this.reports.executiveSummary(user, {
      shop_id: shopId,
      date_from: dateFrom,
      date_to: dateTo,
    });
  }

  @RequirePermission('report:view')
  @Get('inventory-aging')
  inventoryAging(
    @CurrentUser() user: RequestUser,
    @Query('shop_id') shopId?: string,
    @Query('bucket') bucket?: string,
  ) {
    return this.reports.inventoryAging(user, { shop_id: shopId, bucket });
  }

  @RequirePermission('report:view')
  @Get('rfq-summary')
  rfqSummary(
    @CurrentUser() user: RequestUser,
    @Query('shop_id') shopId?: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
  ) {
    return this.reports.rfqSummary(user, { shop_id: shopId, date_from: dateFrom, date_to: dateTo });
  }

  @RequirePermission('report:view')
  @Get('saved-filters')
  savedFilters(@CurrentUser() user: RequestUser, @Query('report_type') reportType?: string) {
    return this.reports.listSavedFilters(user, reportType);
  }

  @RequirePermission('report:view')
  @Post('saved-filters')
  createSavedFilter(@CurrentUser() user: RequestUser, @Body() body: CreateSavedFilterDto) {
    return this.reports.createSavedFilter(user, {
      reportType: body.reportType,
      name: body.name,
      filterJson: body.filterJson as Prisma.InputJsonValue,
    });
  }

  @RequirePermission('report:view')
  @Delete('saved-filters/:id')
  deleteSavedFilter(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.reports.deleteSavedFilter(user, id);
  }
}
