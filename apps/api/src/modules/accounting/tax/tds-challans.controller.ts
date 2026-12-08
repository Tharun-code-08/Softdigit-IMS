import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { TdsChallanStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDateString, IsEnum, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import type { Response } from 'express';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { TdsChallansService } from './tds-challans.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

const money = { maxDecimalPlaces: 2 } as const;

export class CreateTdsChallanDto {
  @ApiProperty({ description: 'The shop whose books the payment is posted in' }) @IsUUID() shopId!: string;
  @ApiProperty({ description: 'The nature of payment: the TDS section the tax was deducted under' }) @IsUUID() sectionId!: string;
  @ApiPropertyOptional({ enum: ['200', '400'], default: '200', description: '200: TDS payable by the taxpayer; 400: on regular assessment' }) @IsOptional() @IsIn(['200', '400']) minorHead?: string;
  @ApiProperty({ example: '2027-28' }) @IsString() @Matches(/^\d{4}-\d{2}$/, { message: 'The assessment year is written 2027-28' }) assessmentYear!: string;
  @ApiProperty({ example: '0510032', description: "The bank branch's BSR code on the challan (7 digits)" }) @IsString() @IsNotEmpty() @MaxLength(7) bsrCode!: string;
  @ApiProperty({ example: '00123', description: 'The challan serial number (5 digits)' }) @IsString() @IsNotEmpty() @MaxLength(5) challanSerial!: string;
  @ApiProperty({ example: '2026-11-07' }) @IsDateString() depositDate!: string;
  @ApiProperty({ example: 2100 }) @IsNumber(money) @Min(0) tds!: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber(money) @Min(0) surcharge?: number;
  @ApiPropertyOptional({ description: 'Health and education cess' }) @IsOptional() @IsNumber(money) @Min(0) cess?: number;
  @ApiPropertyOptional({ description: 'Interest for late deduction or payment (section 201(1A))' }) @IsOptional() @IsNumber(money) @Min(0) interest?: number;
  @ApiPropertyOptional({ description: 'Late filing fee (section 234E)' }) @IsOptional() @IsNumber(money) @Min(0) fee?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber(money) @Min(0) other?: number;
  @ApiPropertyOptional({ description: 'The bank or cash account it was paid from (needed once the books are active)' }) @IsOptional() @IsUUID() bankAccountId?: string;
  @ApiPropertyOptional({ description: 'Where interest, fee and other are charged (default Interest and Fees on Taxes)' }) @IsOptional() @IsUUID() expenseAccountId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) remarks?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 4, description: "The quarter of its assessment year's financial year whose return it is for: needed when it pays no TDS (interest or a late fee alone)" })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(4)
  quarter?: number;
  @ApiPropertyOptional({ type: [String], description: "Bills whose TDS it paid" }) @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) supplierBillIds?: string[];
  @ApiPropertyOptional({ type: [String], description: "Advances whose TDS it paid" }) @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) paymentEntryIds?: string[];
}

export class TdsChallanDeductionsDto {
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) supplierBillIds?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) paymentEntryIds?: string[];
}

export class VoidTdsChallanDto {
  @ApiProperty({ example: 'Recorded with the wrong serial number' }) @IsString() @IsNotEmpty() @MaxLength(300) reason!: string;
}

export class TdsChallanListQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() sectionId?: string;
  @ApiPropertyOptional({ enum: TdsChallanStatus }) @IsOptional() @IsEnum(TdsChallanStatus) status?: TdsChallanStatus;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) take?: number;
}

export class UnpaidDeductionsQueryDto {
  @ApiProperty() @IsUUID() sectionId!: string;
  @ApiPropertyOptional({ description: 'Deducted up to this day (the challan date)' }) @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional({ example: '2027-28', description: "Deducted in this assessment year's financial year (the challan's)" })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}$/, { message: 'The assessment year is written 2027-28' })
  assessmentYear?: string;
}

export class Form26qQueryDto {
  @ApiProperty({ example: '2026-27' }) @IsString() @Matches(/^\d{4}-\d{2}$/, { message: 'The financial year is written 2026-27' }) fiscalYear!: string;
  @ApiProperty({ example: 3, description: '1 April to June, 2 July to September, 3 October to December, 4 January to March' }) @Type(() => Number) @IsInt() @Min(1) @Max(4) quarter!: number;
}

export class Form16aDto {
  @ApiProperty() @IsUUID() supplierId!: string;
  @ApiProperty({ example: '2026-27' }) @IsString() @Matches(/^\d{4}-\d{2}$/, { message: 'The financial year is written 2026-27' }) fiscalYear!: string;
  @ApiProperty({ example: 3 }) @Type(() => Number) @IsInt() @Min(1) @Max(4) quarter!: number;
  @ApiProperty({ example: 'GHJKLTZ', description: 'The certificate number TRACES printed on the Form 16A' }) @IsString() @IsNotEmpty() @MaxLength(20) certificateNumber!: string;
  @ApiProperty({ example: '2027-02-10' }) @IsDateString() issuedOn!: string;
  @ApiPropertyOptional({ nullable: true, example: '2027-02-11' }) @IsOptional() @IsDateString() sentOn?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) remarks?: string;
}

/**
 * TDS challans, Form 26Q and Form 16A. They are the company's (TDS is paid and filed under its TAN), so reading and
 * matching cover every shop; recording and voiding a challan check the user's shops, as they post to that shop's books.
 */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('compliance', 'accounting')
// Pro and Plus: the everyday accounting a trial does not include. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_standard')
@Controller('accounting/tds')
export class TdsChallansController {
  constructor(private readonly challans: TdsChallansService) {}

  @RequirePermission('compliance:read')
  @Get('challans')
  @ApiOperation({ summary: 'TDS challans, newest first, with how much of each is matched to deductions' })
  list(@CurrentUser() user: RequestUser, @Query() query: TdsChallanListQueryDto) {
    return this.challans.list(requireCompanyId(user), query);
  }

  @RequirePermission('compliance:read')
  @Get('challans/deductions')
  @ApiOperation({ summary: 'The deductions under a section that no challan has paid yet' })
  unpaid(@CurrentUser() user: RequestUser, @Query() query: UnpaidDeductionsQueryDto) {
    return this.challans.unpaidDeductions(requireCompanyId(user), query);
  }

  @RequirePermission('compliance:read')
  @Get('challans/:id')
  get(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.challans.get(requireCompanyId(user), id);
  }

  @RequirePermission('compliance:write')
  @Post('challans')
  @ApiOperation({ summary: 'Record a TDS challan and post it: Dr TDS Payable (and interest, fee), Cr the bank; with the deductions it paid' })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateTdsChallanDto) {
    return this.challans.create(user, requireCompanyId(user), dto);
  }

  @RequirePermission('compliance:write')
  @Post('challans/:id/void')
  @HttpCode(200)
  @ApiOperation({ summary: 'Void a TDS challan: its voucher is reversed and the deductions it paid are free again' })
  void(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: VoidTdsChallanDto) {
    return this.challans.void(user, requireCompanyId(user), id, dto.reason);
  }

  @RequirePermission('compliance:write')
  @Post('challans/:id/allocations')
  @HttpCode(200)
  @ApiOperation({ summary: 'Add deductions a challan paid' })
  allocate(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: TdsChallanDeductionsDto) {
    return this.challans.allocate(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('compliance:write')
  @Delete('challans/:id/allocations/:allocationId')
  @ApiOperation({ summary: 'Take a deduction off a challan' })
  deallocate(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Param('allocationId', new ParseUUIDPipe()) allocationId: string) {
    return this.challans.deallocate(user, requireCompanyId(user), id, allocationId);
  }

  @RequirePermission('compliance:report')
  @Get('26q')
  @ApiOperation({ summary: "Form 26Q's data for a quarter: the deductor, challans, deductions with their challans, Form 16A, and what to look at" })
  form26q(@CurrentUser() user: RequestUser, @Query() query: Form26qQueryDto) {
    return this.challans.form26q(requireCompanyId(user), query);
  }

  @RequirePermission('compliance:report')
  // Downloading a report starts at Pro; the trial reads it on screen.
  @RequiresPlanFeature('report_export', { reads: true })
  @Get('26q/csv')
  @ApiOperation({ summary: "Form 26Q's deductions as CSV, each with its challan" })
  async form26qCsv(@CurrentUser() user: RequestUser, @Query() query: Form26qQueryDto, @Res() res: Response) {
    const file = await this.challans.form26qCsv(requireCompanyId(user), query);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.filename}"` });
    res.send(file.content);
  }

  @RequirePermission('compliance:write')
  @Put('16a')
  @ApiOperation({ summary: 'Record (or change) the Form 16A issued to a supplier for a quarter' })
  recordForm16a(@CurrentUser() user: RequestUser, @Body() dto: Form16aDto) {
    return this.challans.recordForm16a(user, requireCompanyId(user), dto);
  }

  @RequirePermission('compliance:write')
  @Delete('16a/:id')
  removeForm16a(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.challans.removeForm16a(user, requireCompanyId(user), id);
  }
}
