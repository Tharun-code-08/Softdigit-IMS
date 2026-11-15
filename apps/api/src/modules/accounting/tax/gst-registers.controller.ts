import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsDateString, IsIn, IsOptional, IsUUID } from 'class-validator';
import type { Response } from 'express';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { GstRegistersService } from './gst-registers.service';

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

const sendCsv = (res: Response, file: { filename: string; content: string }) => {
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.filename}"` });
  res.send(file.content);
};

/** GST registers and the HSN summary; reading them needs accounting:report. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting/gst-reports')
export class GstRegistersController {
  constructor(private readonly registers: GstRegistersService) {}

  @RequirePermission('accounting:report')
  @Get('sales-register')
  @ApiOperation({ summary: 'Sales register: invoices, debit notes and credit notes with their GST, by document or by line' })
  sales(@CurrentUser() user: RequestUser, @Query() query: GstRegisterQueryDto) {
    return this.registers.salesRegister(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('sales-register/csv')
  @ApiOperation({ summary: 'The sales register as CSV' })
  async salesCsv(@CurrentUser() user: RequestUser, @Query() query: GstRegisterQueryDto, @Res() res: Response) {
    sendCsv(res, await this.registers.salesRegisterCsv(requireCompanyId(user), query));
  }

  @RequirePermission('accounting:report')
  @Get('purchase-register')
  @ApiOperation({ summary: 'Purchase register: supplier bills and returns with their GST and input tax credit, by document or by line' })
  purchases(@CurrentUser() user: RequestUser, @Query() query: GstRegisterQueryDto) {
    return this.registers.purchaseRegister(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('purchase-register/csv')
  @ApiOperation({ summary: 'The purchase register as CSV' })
  async purchasesCsv(@CurrentUser() user: RequestUser, @Query() query: GstRegisterQueryDto, @Res() res: Response) {
    sendCsv(res, await this.registers.purchaseRegisterCsv(requireCompanyId(user), query));
  }

  @RequirePermission('accounting:report')
  @Get('hsn-summary')
  @ApiOperation({ summary: 'HSN summary of outward (B2B and B2C) or inward supplies, net of notes and returns' })
  hsn(@CurrentUser() user: RequestUser, @Query() query: HsnSummaryQueryDto) {
    return this.registers.hsnSummary(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('hsn-summary/csv')
  @ApiOperation({ summary: 'The HSN summary as CSV' })
  async hsnCsv(@CurrentUser() user: RequestUser, @Query() query: HsnSummaryQueryDto, @Res() res: Response) {
    sendCsv(res, await this.registers.hsnSummaryCsv(requireCompanyId(user), query));
  }
}
