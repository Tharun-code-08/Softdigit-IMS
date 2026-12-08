import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsDateString, IsIn, IsOptional, IsUUID, Matches } from 'class-validator';
import type { Response } from 'express';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { GstRegistersService } from './gst-registers.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

export class GstReportQueryDto {
  @ApiPropertyOptional({ example: '2026-11-01', description: 'Defaults to the start of this month' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-30', description: 'Defaults to today' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ description: "One GSTIN's documents (the shops registered under it)" })
  @IsOptional()
  @IsUUID()
  registrationId?: string;

  @ApiPropertyOptional({ description: "One shop's documents" })
  @IsOptional()
  @IsUUID()
  shopId?: string;
}

export class Gstr3bQueryDto extends GstReportQueryDto {
  @ApiPropertyOptional({ enum: ['auto', 'books'], description: "Input tax credit from the month's GSTR-2B when uploaded (auto, the default) or from the books" })
  @IsOptional()
  @IsIn(['auto', 'books'])
  itc?: 'auto' | 'books';
}

export class GstRegisterQueryDto extends GstReportQueryDto {
  @ApiPropertyOptional({ enum: ['documents', 'items'], description: 'One row per document (default) or per line' })
  @IsOptional()
  @IsIn(['documents', 'items'])
  view?: 'documents' | 'items';
}

export class HsnSummaryQueryDto extends GstReportQueryDto {
  @ApiPropertyOptional({ enum: ['outward', 'inward'], description: 'Sales (default) or purchases' })
  @IsOptional()
  @IsIn(['outward', 'inward'])
  side?: 'outward' | 'inward';
}

export class ReturnMonthQueryDto {
  @ApiProperty({ example: '2026-11', description: 'The return month' })
  @Matches(/^\d{4}-\d{2}$/, { message: 'month must be YYYY-MM' })
  month!: string;

  @ApiPropertyOptional({ description: 'The GSTIN to file for, when the company has more than one' })
  @IsOptional()
  @IsUUID()
  registrationId?: string;

  @ApiPropertyOptional({ description: "One shop's documents" })
  @IsOptional()
  @IsUUID()
  shopId?: string;

  @ApiPropertyOptional({ enum: ['auto', 'books'], description: "GSTR-3B only: input tax credit from the month's GSTR-2B when uploaded (auto, the default) or from the books" })
  @IsOptional()
  @IsIn(['auto', 'books'])
  itc?: 'auto' | 'books';
}

const sendCsv = (res: Response, file: { filename: string; content: string }) => {
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.filename}"` });
  res.send(file.content);
};

/** GST registers, the HSN summary, GSTR-1 and GSTR-3B; reading them needs compliance:report. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('compliance')
@Controller('accounting/gst-reports')
export class GstRegistersController {
  constructor(private readonly registers: GstRegistersService) {}

  @RequirePermission('compliance:report')
  @Get('sales-register')
  @ApiOperation({ summary: 'Sales register: invoices, debit notes and credit notes with their GST, by document or by line' })
  sales(@CurrentUser() user: RequestUser, @Query() query: GstRegisterQueryDto) {
    return this.registers.salesRegister(requireCompanyId(user), query);
  }

  @RequirePermission('compliance:report')
  // Downloading a report starts at Pro; the trial reads it on screen.
  @RequiresPlanFeature('report_export', { reads: true })
  @Get('sales-register/csv')
  @ApiOperation({ summary: 'The sales register as CSV' })
  async salesCsv(@CurrentUser() user: RequestUser, @Query() query: GstRegisterQueryDto, @Res() res: Response) {
    sendCsv(res, await this.registers.salesRegisterCsv(requireCompanyId(user), query));
  }

  @RequirePermission('compliance:report')
  @Get('purchase-register')
  @ApiOperation({ summary: 'Purchase register: supplier bills and returns with their GST and input tax credit, by document or by line' })
  purchases(@CurrentUser() user: RequestUser, @Query() query: GstRegisterQueryDto) {
    return this.registers.purchaseRegister(requireCompanyId(user), query);
  }

  @RequirePermission('compliance:report')
  // Downloading a report starts at Pro; the trial reads it on screen.
  @RequiresPlanFeature('report_export', { reads: true })
  @Get('purchase-register/csv')
  @ApiOperation({ summary: 'The purchase register as CSV' })
  async purchasesCsv(@CurrentUser() user: RequestUser, @Query() query: GstRegisterQueryDto, @Res() res: Response) {
    sendCsv(res, await this.registers.purchaseRegisterCsv(requireCompanyId(user), query));
  }

  @RequirePermission('compliance:report')
  @Get('hsn-summary')
  @ApiOperation({ summary: 'HSN summary of outward (B2B and B2C) or inward supplies, net of notes and returns' })
  hsn(@CurrentUser() user: RequestUser, @Query() query: HsnSummaryQueryDto) {
    return this.registers.hsnSummary(requireCompanyId(user), query);
  }

  @RequirePermission('compliance:report')
  // Downloading a report starts at Pro; the trial reads it on screen.
  @RequiresPlanFeature('report_export', { reads: true })
  @Get('hsn-summary/csv')
  @ApiOperation({ summary: 'The HSN summary as CSV' })
  async hsnCsv(@CurrentUser() user: RequestUser, @Query() query: HsnSummaryQueryDto, @Res() res: Response) {
    sendCsv(res, await this.registers.hsnSummaryCsv(requireCompanyId(user), query));
  }

  @RequirePermission('compliance:report')
  @Get('gstr1')
  @ApiOperation({ summary: 'GSTR-1: B2B, B2CL, B2CS, credit and debit notes, nil-rated supplies, HSN summary and documents issued' })
  gstr1(@CurrentUser() user: RequestUser, @Query() query: GstReportQueryDto) {
    return this.registers.gstr1(requireCompanyId(user), query);
  }

  @RequirePermission('compliance:report')
  @Get('gstr1/json')
  @ApiOperation({ summary: "GSTR-1 for one GSTIN and month in the GST portal's JSON" })
  async gstr1Json(@CurrentUser() user: RequestUser, @Query() query: ReturnMonthQueryDto, @Res() res: Response) {
    const file = await this.registers.gstr1Json(requireCompanyId(user), query);
    res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.filename}"` });
    res.send(file.content);
  }

  @RequirePermission('compliance:report')
  @Get('gstr3b')
  @ApiOperation({ summary: "GSTR-3B: outward and reverse charge supplies, inter-state supplies to unregistered persons, input tax credit (from the month's GSTR-2B when uploaded), exempt inward supplies" })
  gstr3b(@CurrentUser() user: RequestUser, @Query() query: Gstr3bQueryDto) {
    return this.registers.gstr3b(requireCompanyId(user), query);
  }

  @RequirePermission('compliance:report')
  @Get('gstr3b/json')
  @ApiOperation({ summary: "GSTR-3B for one GSTIN and month in the GST portal's JSON" })
  async gstr3bJson(@CurrentUser() user: RequestUser, @Query() query: ReturnMonthQueryDto, @Res() res: Response) {
    const file = await this.registers.gstr3bJson(requireCompanyId(user), query);
    res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.filename}"` });
    res.send(file.content);
  }
}
