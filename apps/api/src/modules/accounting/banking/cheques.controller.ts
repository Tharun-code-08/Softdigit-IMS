import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags, PartialType } from '@nestjs/swagger';
import { ChequeDateStyle, ChequePaper } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import type { Response } from 'express';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { ChequePrintService } from './cheque-print.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

class ChequePointDto {
  @ApiProperty({ description: 'Millimetres from the left edge' }) @IsNumber() @Min(0) @Max(300) x!: number;
  @ApiProperty({ description: 'Millimetres from the top edge' }) @IsNumber() @Min(0) @Max(300) y!: number;
}
class ChequeDatePointDto extends ChequePointDto {
  @ApiProperty({ description: 'Millimetres between the date boxes' }) @IsNumber() @Min(2) @Max(15) spacing!: number;
}
class ChequeWidePointDto extends ChequePointDto {
  @ApiProperty() @IsNumber() @Min(10) @Max(300) width!: number;
}
class ChequeWordsPointDto extends ChequeWidePointDto {
  @ApiProperty() @IsNumber() @Min(3) @Max(30) lineHeight!: number;
}

export class ChequeLayoutDto {
  @ApiProperty({ type: ChequeDatePointDto }) @ValidateNested() @Type(() => ChequeDatePointDto) date!: ChequeDatePointDto;
  @ApiProperty({ type: ChequeWidePointDto }) @ValidateNested() @Type(() => ChequeWidePointDto) payee!: ChequeWidePointDto;
  @ApiProperty({ type: ChequeWordsPointDto }) @ValidateNested() @Type(() => ChequeWordsPointDto) amountWords!: ChequeWordsPointDto;
  @ApiProperty({ type: ChequePointDto }) @ValidateNested() @Type(() => ChequePointDto) amountFigures!: ChequePointDto;
  @ApiProperty({ type: ChequePointDto }) @ValidateNested() @Type(() => ChequePointDto) accountNumber!: ChequePointDto;
  @ApiProperty({ type: ChequePointDto }) @ValidateNested() @Type(() => ChequePointDto) signatory!: ChequePointDto;
  @ApiProperty({ type: ChequePointDto }) @ValidateNested() @Type(() => ChequePointDto) acPayee!: ChequePointDto;
}

export class ChequeTemplateDto {
  @ApiProperty({ example: 'HDFC cheque' }) @IsString() @IsNotEmpty() @MaxLength(100) name!: string;
  @ApiPropertyOptional({ nullable: true, description: 'The bank account whose cheques it prints' }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() bankAccountId?: string | null;
  @ApiPropertyOptional({ enum: ChequePaper }) @IsOptional() @IsEnum(ChequePaper) paper?: ChequePaper;
  @ApiPropertyOptional({ example: 202 }) @IsOptional() @IsNumber({ maxDecimalPlaces: 1 }) @Min(50) @Max(300) widthMm?: number;
  @ApiPropertyOptional({ example: 92 }) @IsOptional() @IsNumber({ maxDecimalPlaces: 1 }) @Min(30) @Max(300) heightMm?: number;
  @ApiPropertyOptional({ description: 'Moves everything right (or left, negative), in mm' }) @IsOptional() @IsNumber({ maxDecimalPlaces: 1 }) @Min(-50) @Max(50) offsetXMm?: number;
  @ApiPropertyOptional({ description: 'Moves everything down (or up, negative), in mm' }) @IsOptional() @IsNumber({ maxDecimalPlaces: 1 }) @Min(-50) @Max(50) offsetYMm?: number;
  @ApiPropertyOptional({ example: 11 }) @IsOptional() @Type(() => Number) @IsInt() @Min(7) @Max(18) fontSizePt?: number;
  @ApiPropertyOptional({ enum: ChequeDateStyle }) @IsOptional() @IsEnum(ChequeDateStyle) dateStyle?: ChequeDateStyle;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() acPayee?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() printAccountNumber?: boolean;
  @ApiPropertyOptional({ nullable: true, example: 'For Welsolved Retail Pvt Ltd' }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(100) signatoryText?: string | null;
  @ApiPropertyOptional({ type: ChequeLayoutDto, description: 'Defaults to a CTS-2010 leaf' }) @IsOptional() @ValidateNested() @Type(() => ChequeLayoutDto) layout?: ChequeLayoutDto;
}

export class UpdateChequeTemplateDto extends PartialType(ChequeTemplateDto) {}

class ChequeSourceDto {
  @ApiProperty({ enum: ['SUPPLIER_PAYMENT', 'PAYMENT_ENTRY'] }) @IsIn(['SUPPLIER_PAYMENT', 'PAYMENT_ENTRY']) type!: 'SUPPLIER_PAYMENT' | 'PAYMENT_ENTRY';
  @ApiProperty() @IsUUID() id!: string;
}

export class PrintChequeDto {
  @ApiPropertyOptional({ type: ChequeSourceDto, description: 'A supplier payment or payment entry: its payee, amount and date' }) @IsOptional() @ValidateNested() @Type(() => ChequeSourceDto) source?: ChequeSourceDto;
  @ApiPropertyOptional({ description: "The payee (the name on the cheque; defaults to the payment's party)" }) @IsOptional() @IsString() @MaxLength(150) payee?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(999999999999) amount?: number;
  @ApiPropertyOptional({ description: "The cheque's date (defaults to the payment's)" }) @IsOptional() @IsDateString() date?: string;
}

/** Cheque printing: reading templates needs accounting:read; changing them and printing cheques, accounting:bank. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Pro and Plus: the everyday accounting a trial does not include. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_standard')
@Controller('accounting/cheque-templates')
export class ChequesController {
  constructor(private readonly cheques: ChequePrintService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: 'Cheque print templates' })
  list(@CurrentUser() user: RequestUser) {
    return this.cheques.templates(requireCompanyId(user));
  }

  @RequirePermission('accounting:bank')
  @Post()
  @ApiOperation({ summary: 'Add a cheque print template (a CTS-2010 leaf unless the layout is given)' })
  create(@CurrentUser() user: RequestUser, @Body() dto: ChequeTemplateDto) {
    return this.cheques.createTemplate(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:bank')
  @Patch(':id')
  @ApiOperation({ summary: 'Change a cheque print template' })
  update(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateChequeTemplateDto) {
    return this.cheques.updateTemplate(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:bank')
  @Delete(':id')
  @ApiOperation({ summary: 'Delete a cheque print template' })
  remove(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.cheques.removeTemplate(user, requireCompanyId(user), id);
  }

  @RequirePermission('accounting:bank')
  @Post(':id/print')
  @HttpCode(200)
  @ApiOperation({ summary: 'Print a cheque as a PDF: for a supplier payment or payment entry, or for the payee, amount and date given' })
  async print(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: PrintChequeDto, @Res() res: Response) {
    const { buffer, filename } = await this.cheques.print(user, requireCompanyId(user), id, dto);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' });
    res.send(buffer);
  }
}
