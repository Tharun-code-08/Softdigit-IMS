import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags, OmitType, PartialType } from '@nestjs/swagger';
import { BankGuaranteeKind, BankGuaranteeStatus, GlPartyType } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsDateString, IsEnum, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { BankGuaranteesService } from './bank-guarantees.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

export class BankGuaranteeDto {
  @ApiProperty({ enum: BankGuaranteeKind, description: 'GIVEN: issued by your bank for someone; RECEIVED: issued in your favour' }) @IsEnum(BankGuaranteeKind) kind!: BankGuaranteeKind;
  @ApiProperty({ example: 'BG/2026/0042' }) @IsString() @IsNotEmpty() @MaxLength(50) guaranteeNumber!: string;
  @ApiPropertyOptional({ nullable: true, description: 'Given: your bank account it was issued against' }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() bankAccountId?: string | null;
  @ApiPropertyOptional({ description: "The issuing bank (defaults to the bank account's)" }) @IsOptional() @IsString() @MaxLength(100) bankName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) branch?: string;
  @ApiPropertyOptional({ enum: GlPartyType, nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsEnum(GlPartyType) partyType?: GlPartyType | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() partyId?: string | null;
  @ApiProperty({ description: 'Who it is in favour of' }) @IsString() @IsNotEmpty() @MaxLength(150) beneficiary!: string;
  @ApiPropertyOptional({ example: 'Performance guarantee for PO-2026-00012' }) @IsOptional() @IsString() @MaxLength(300) purpose?: string;
  @ApiProperty() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(999999999999) amount!: number;
  @ApiProperty({ example: '2026-11-01' }) @IsDateString() issueDate!: string;
  @ApiProperty({ example: '2027-10-31' }) @IsDateString() expiryDate!: string;
  @ApiPropertyOptional({ nullable: true, description: 'The last day a claim can be made, after expiry' }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsDateString() claimExpiryDate?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) marginMoney?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) charges?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(50) fixedDepositNumber?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class UpdateBankGuaranteeDto extends PartialType(OmitType(BankGuaranteeDto, ['kind'] as const)) {}

export class CloseBankGuaranteeDto {
  @ApiPropertyOptional({ description: 'Defaults to today' }) @IsOptional() @IsDateString() date?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class BankGuaranteesQueryDto {
  @ApiPropertyOptional({ enum: BankGuaranteeKind }) @IsOptional() @IsEnum(BankGuaranteeKind) kind?: BankGuaranteeKind;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'RELEASED', 'INVOKED', 'CANCELLED', 'ALL'] }) @IsOptional() @IsIn(['ACTIVE', 'RELEASED', 'INVOKED', 'CANCELLED', 'ALL']) status?: BankGuaranteeStatus | 'ALL';
  @ApiPropertyOptional({ description: 'Active ones expiring within so many days (or already expired)' }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) expiringWithinDays?: number;
}

/** The bank guarantee register: reading needs accounting:read; changing it, accounting:bank. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Advanced accounting: Starter and Growth. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_advanced')
@Controller('accounting/bank-guarantees')
export class BankGuaranteesController {
  constructor(private readonly guarantees: BankGuaranteesService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: 'Bank guarantees given and received, soonest expiry first, with what is active, expiring and lapsed' })
  list(@CurrentUser() user: RequestUser, @Query() query: BankGuaranteesQueryDto) {
    return this.guarantees.list(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:bank')
  @Post()
  @ApiOperation({ summary: 'Record a bank guarantee given or received' })
  create(@CurrentUser() user: RequestUser, @Body() dto: BankGuaranteeDto) {
    return this.guarantees.create(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:bank')
  @Patch(':id')
  @ApiOperation({ summary: "Change an active guarantee's details, or extend it" })
  update(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateBankGuaranteeDto) {
    return this.guarantees.update(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:bank')
  @Post(':id/release')
  @HttpCode(200)
  @ApiOperation({ summary: 'Release a guarantee (returned or discharged)' })
  release(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CloseBankGuaranteeDto) {
    return this.guarantees.close(user, requireCompanyId(user), id, 'RELEASED', dto);
  }

  @RequirePermission('accounting:bank')
  @Post(':id/invoke')
  @HttpCode(200)
  @ApiOperation({ summary: 'Record that a guarantee was invoked (claimed)' })
  invoke(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CloseBankGuaranteeDto) {
    return this.guarantees.close(user, requireCompanyId(user), id, 'INVOKED', dto);
  }

  @RequirePermission('accounting:bank')
  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel a guarantee recorded in error or withdrawn' })
  cancel(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CloseBankGuaranteeDto) {
    return this.guarantees.close(user, requireCompanyId(user), id, 'CANCELLED', dto);
  }
}
