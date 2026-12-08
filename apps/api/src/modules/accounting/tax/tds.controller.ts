import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsDateString, IsIn, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import type { Response } from 'express';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../../common/decorators/require-any-permission.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { TdsService } from './tds.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

export class TdsSectionDto {
  @ApiProperty({ example: '194C' })
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  code!: string;

  @ApiProperty({ example: 'Payment to contractors' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ example: 1, description: '% for an individual or HUF' })
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(100)
  rateIndividual!: number;

  @ApiProperty({ example: 2, description: '% for anyone else' })
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(100)
  rateOther!: number;

  @ApiProperty({ example: 20, description: '% when the supplier has no PAN' })
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(100)
  rateNoPan!: number;

  @ApiPropertyOptional({ example: 30000, description: 'TDS applies to a bill above this' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  singleThreshold?: number | null;

  @ApiPropertyOptional({ example: 100000, description: "TDS applies once the supplier's total in the fiscal year passes this" })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  annualThreshold?: number | null;

  @ApiPropertyOptional({ description: 'Only the amount above the yearly threshold is taxed (194Q)' })
  @IsOptional()
  @IsBoolean()
  onExcessOnly?: boolean;

  @ApiPropertyOptional({ description: 'The TDS Payable account it posts to (else the default one)' })
  @IsOptional()
  @IsUUID()
  accountId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateTdsSectionDto extends PartialType(TdsSectionDto) {}

export class TdsCertificateDto {
  @ApiProperty()
  @IsUUID()
  supplierId!: string;

  @ApiProperty()
  @IsUUID()
  sectionId!: string;

  @ApiProperty({ example: 'LDC/2026/000123' })
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  certificateNumber!: string;

  @ApiProperty({ example: 0.5 })
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(100)
  rate!: number;

  @ApiProperty({ example: 500000, description: 'Bills (values before GST) up to this take the lower rate' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  limitAmount!: number;

  @ApiProperty({ example: '2026-04-01' })
  @IsDateString()
  validFrom!: string;

  @ApiProperty({ example: '2027-03-31' })
  @IsDateString()
  validTo!: string;
}

export class UpdateTdsCertificateDto extends PartialType(TdsCertificateDto) {}

export class TdsPreviewDto {
  @ApiProperty()
  @IsUUID()
  supplierId!: string;

  @ApiPropertyOptional({ description: "Defaults to the supplier's section" })
  @IsOptional()
  @IsUUID()
  sectionId?: string;

  @ApiProperty({ example: 60000, description: "The amount taxed: an advance's part not allocated to bills, or a bill's value before GST" })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  base!: number;

  @ApiPropertyOptional({ example: '2026-11-15', description: 'Defaults to today' })
  @IsOptional()
  @IsDateString()
  date?: string;

  @ApiPropertyOptional({ enum: ['advance', 'bill'], description: 'An advance payment (default) or a bill' })
  @IsOptional()
  @IsIn(['advance', 'bill'])
  kind?: 'advance' | 'bill';
}

export class TdsReportQueryDto {
  @ApiPropertyOptional({ example: '2026-04-01', description: 'Defaults to the start of the fiscal year' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ example: '2026-06-30', description: 'Defaults to today' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ description: 'One section only' })
  @IsOptional()
  @IsUUID()
  sectionId?: string;

  @ApiPropertyOptional({ description: 'One supplier only' })
  @IsOptional()
  @IsUUID()
  supplierId?: string;
}

/**
 * TDS masters: reading needs compliance:read; changing them needs compliance:write. The computation report needs compliance:report.
 *
 * TDS belongs to Compliance and reads the books, so its routes need both modules. Two of them are asked by document forms
 * (the supplier form lists the sections, a payment entry previews what it will deduct): they follow the books alone and also
 * open to accounting:read, so that switching GST & TDS off never changes what a document says it will deduct.
 */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('compliance', 'accounting')
// Pro and Plus: the everyday accounting a trial does not include. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_standard')
@Controller('accounting/tds')
export class TdsController {
  constructor(private readonly tds: TdsService) {}

  @RequiresModule('accounting')
  @RequireAnyPermission('compliance:read', 'accounting:read')
  @Get()
  @ApiOperation({ summary: "The TDS sections, and suppliers' lower deduction certificates with how much of each is used" })
  overview(@CurrentUser() user: RequestUser) {
    return this.tds.overview(requireCompanyId(user));
  }

  @RequirePermission('compliance:report')
  @Get('report')
  @ApiOperation({ summary: 'TDS computation: bills and advances under each section in a period, per section and supplier, and TDS Payable' })
  report(@CurrentUser() user: RequestUser, @Query() query: TdsReportQueryDto) {
    return this.tds.report(requireCompanyId(user), query);
  }

  @RequirePermission('compliance:report')
  // Downloading a report starts at Pro; the trial reads it on screen.
  @RequiresPlanFeature('report_export', { reads: true })
  @Get('report/csv')
  @ApiOperation({ summary: "The TDS computation report's rows as CSV" })
  async reportCsv(@CurrentUser() user: RequestUser, @Query() query: TdsReportQueryDto, @Res() res: Response) {
    const file = await this.tds.reportCsv(requireCompanyId(user), query);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.filename}"` });
    res.send(file.content);
  }

  @RequiresModule('accounting')
  @RequireAnyPermission('compliance:read', 'accounting:read')
  @Post('preview')
  @ApiOperation({ summary: 'The TDS a payment to a supplier (its unallocated part) or a bill would deduct; saves nothing' })
  preview(@CurrentUser() user: RequestUser, @Body() dto: TdsPreviewDto) {
    return this.tds.preview(requireCompanyId(user), dto);
  }

  @RequirePermission('compliance:write')
  @Post('seed-defaults')
  @ApiOperation({ summary: 'Add the standard sections (194C, 194J, 194H, 194I, 194Q) the company does not have yet' })
  seed(@CurrentUser() user: RequestUser) {
    return this.tds.seedDefaults(user, requireCompanyId(user));
  }

  @RequirePermission('compliance:write')
  @Post('sections')
  @ApiOperation({ summary: 'Add a TDS section' })
  createSection(@CurrentUser() user: RequestUser, @Body() dto: TdsSectionDto) {
    return this.tds.createSection(user, requireCompanyId(user), dto);
  }

  @RequirePermission('compliance:write')
  @Patch('sections/:id')
  @ApiOperation({ summary: 'Change a TDS section (bills from now on)' })
  updateSection(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateTdsSectionDto) {
    return this.tds.updateSection(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('compliance:write')
  @Post('certificates')
  @ApiOperation({ summary: "Record a supplier's lower deduction certificate (section 197)" })
  createCertificate(@CurrentUser() user: RequestUser, @Body() dto: TdsCertificateDto) {
    return this.tds.createCertificate(user, requireCompanyId(user), dto);
  }

  @RequirePermission('compliance:write')
  @Patch('certificates/:id')
  @ApiOperation({ summary: "Change a lower deduction certificate's rate, limit or dates" })
  updateCertificate(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateTdsCertificateDto) {
    return this.tds.updateCertificate(user, requireCompanyId(user), id, dto);
  }
}
