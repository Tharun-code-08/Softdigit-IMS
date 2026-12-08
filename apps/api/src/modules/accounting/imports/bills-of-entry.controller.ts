import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { BillOfEntryStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { BillsOfEntryService } from './bills-of-entry.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

export class BillOfEntryLineDto {
  @ApiProperty({ example: 'Cotton yarn, 40s count' }) @IsString() @IsNotEmpty() @MaxLength(300) description!: string;
  @ApiPropertyOptional({ example: '52051210' }) @IsOptional() @IsString() @MaxLength(8) hsnCode?: string;
  @ApiPropertyOptional({ example: 500 }) @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) quantity?: number;
  @ApiPropertyOptional({ example: 'KGS' }) @IsOptional() @IsString() @MaxLength(20) uom?: string;
  @ApiProperty({ example: 250000, description: 'The value customs assessed, in rupees' }) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) assessableValue!: number;
  @ApiProperty({ example: 27500, description: 'Basic customs duty, social welfare surcharge and any other duty' }) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) customsDuty!: number;
  @ApiProperty({ example: 5, description: 'The IGST rate, on the assessable value plus the duty' }) @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(40) gstRate!: number;
  @ApiPropertyOptional({ example: 13875, description: 'The IGST the bill of entry shows (within a rupee of the rate); worked out when left out' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  igst?: number;
  @ApiPropertyOptional({ example: 0 }) @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) cess?: number;
  @ApiPropertyOptional({ description: 'False when the credit is blocked (section 17(5)): the IGST and cess are then charged with the duty' })
  @IsOptional()
  @IsBoolean()
  itcEligible?: boolean;
}

export class CreateBillOfEntryDto {
  @ApiProperty({ description: 'The importing shop: its GSTIN takes the credit' }) @IsUUID() shopId!: string;
  @ApiProperty({ example: '4567890', description: 'The number customs gave' }) @IsString() @IsNotEmpty() @MaxLength(20) number!: string;
  @ApiProperty({ example: '2026-11-18' }) @IsDateString() date!: string;
  @ApiProperty({ example: 'INMAA1', description: 'The port of import' }) @IsString() @IsNotEmpty() @MaxLength(10) portCode!: string;
  @ApiPropertyOptional({ description: "The overseas supplier's bill for the goods (an import of goods)" }) @IsOptional() @IsUUID() supplierBillId?: string;
  @ApiPropertyOptional({ description: 'The supplier, when no bill is named' }) @IsOptional() @IsUUID() supplierId?: string;
  @ApiPropertyOptional({ description: "Goods from an SEZ unit or developer: its GSTIN" }) @IsOptional() @IsString() @MaxLength(15) sezGstin?: string;
  @ApiPropertyOptional({ description: 'The account the duty is charged to (default Customs Duty)' }) @IsOptional() @IsUUID() dutyAccountId?: string;
  @ApiPropertyOptional({ description: 'The bank or cash account customs was paid from, or the liability it is owed in (default Customs Duty Payable)' })
  @IsOptional()
  @IsUUID()
  payableAccountId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) remarks?: string;
  @ApiProperty({ type: [BillOfEntryLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => BillOfEntryLineDto)
  lines!: BillOfEntryLineDto[];
}

export class VoidBillOfEntryDto {
  @ApiProperty({ example: 'Recorded against the wrong port' }) @IsString() @IsNotEmpty() @MaxLength(300) reason!: string;
}

export class BillOfEntryListQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() shopId?: string;
  @ApiPropertyOptional({ enum: BillOfEntryStatus }) @IsOptional() @IsEnum(BillOfEntryStatus) status?: BillOfEntryStatus;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) take?: number;
}

/** Bills of entry (slice 9.4): reading needs compliance:read; recording or voiding one, compliance:write. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('compliance')
// Pro and Plus: the everyday accounting a trial does not include. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_standard')
@Controller('accounting/bills-of-entry')
export class BillsOfEntryController {
  constructor(private readonly billsOfEntry: BillsOfEntryService) {}

  @RequirePermission('compliance:read')
  @Get()
  @ApiOperation({ summary: 'Bills of entry, newest first' })
  list(@CurrentUser() user: RequestUser, @Query() query: BillOfEntryListQueryDto) {
    return this.billsOfEntry.list(user, requireCompanyId(user), query);
  }

  @RequirePermission('compliance:read')
  @Get('from-bill/:billId')
  @ApiOperation({ summary: "What a bill of entry for an import bill's goods starts from: its lines, values in rupees and HSN rates" })
  draftFromBill(@CurrentUser() user: RequestUser, @Param('billId', new ParseUUIDPipe()) billId: string) {
    return this.billsOfEntry.draftFromBill(user, requireCompanyId(user), billId);
  }

  @RequirePermission('compliance:read')
  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.billsOfEntry.get(user, requireCompanyId(user), id);
  }

  @RequirePermission('compliance:write')
  @Post()
  @ApiOperation({ summary: 'Record a bill of entry and post it: Dr Input IGST/Cess and the duty account, Cr Customs Duty Payable or the bank it was paid from' })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateBillOfEntryDto) {
    return this.billsOfEntry.create(user, requireCompanyId(user), dto);
  }

  @RequirePermission('compliance:write')
  @Post(':id/void')
  @HttpCode(200)
  @ApiOperation({ summary: 'Void a bill of entry: its voucher is reversed and its credit leaves GSTR-3B' })
  void(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: VoidBillOfEntryDto) {
    return this.billsOfEntry.void(user, requireCompanyId(user), id, dto.reason);
  }
}
