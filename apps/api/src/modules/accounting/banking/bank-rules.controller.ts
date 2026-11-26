import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags, PartialType } from '@nestjs/swagger';
import { BankRuleAction, BankRuleSide } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { BankRulesService } from './bank-rules.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

export class BankRuleConditionsDto {
  @ApiPropertyOptional({ nullable: true, description: "One bank account's statements; left out or null for every bank account" })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  bankAccountId?: string | null;

  @ApiPropertyOptional({ enum: BankRuleSide, description: 'Money in, money out, or either' }) @IsOptional() @IsEnum(BankRuleSide) side?: BankRuleSide;

  @ApiProperty({ example: 'CHRG, CHARGES, SMS ALERT', description: 'Words or phrases, comma-separated; any of them in the narration or reference fits' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  matchText!: string;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) amountMin?: number | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) amountMax?: number | null;
}

export class BankRuleDto extends BankRuleConditionsDto {
  @ApiProperty({ example: 'Bank charges' }) @IsString() @IsNotEmpty() @MaxLength(100) name!: string;
  @ApiPropertyOptional({ description: 'Lower runs first (default 100)' }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) priority?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiProperty({ enum: BankRuleAction, description: 'Record the line as a bank journal against an account, or set it aside' }) @IsEnum(BankRuleAction) action!: BankRuleAction;
  @ApiPropertyOptional({ nullable: true, description: 'The account on the other side of the journal (JOURNAL rules)' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  accountId?: string | null;

  @ApiPropertyOptional({ nullable: true, description: "The shop for income and expense accounts (defaults to the bank account's)" })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  shopId?: string | null;

  @ApiPropertyOptional({ nullable: true, description: "The journal's remarks (defaults to the line's narration)" })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(500)
  remarks?: string | null;
}

export class UpdateBankRuleDto extends PartialType(BankRuleDto) {}

/** Bank rules: reading needs accounting:read; changing them, accounting:bank. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Pro and Plus: the everyday accounting a trial does not include. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_standard')
@Controller('accounting/bank-rules')
export class BankRulesController {
  constructor(private readonly rules: BankRulesService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: 'Bank rules, in the order they run' })
  list(@CurrentUser() user: RequestUser) {
    return this.rules.list(requireCompanyId(user));
  }

  @RequirePermission('accounting:bank')
  @Post()
  @ApiOperation({ summary: 'Add a bank rule: lines whose words, side and amount fit are recorded as a journal against an account, or set aside' })
  create(@CurrentUser() user: RequestUser, @Body() dto: BankRuleDto) {
    return this.rules.create(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:read')
  @Post('preview')
  @HttpCode(200)
  @ApiOperation({ summary: 'The statement lines still to reconcile that a rule would handle now' })
  preview(@CurrentUser() user: RequestUser, @Body() dto: BankRuleConditionsDto) {
    return this.rules.preview(requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:bank')
  @Patch(':id')
  @ApiOperation({ summary: 'Change a bank rule, or switch it off' })
  update(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateBankRuleDto) {
    return this.rules.update(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:bank')
  @Delete(':id')
  @ApiOperation({ summary: 'Delete a bank rule (the lines it handled stay as they are)' })
  remove(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.rules.remove(user, requireCompanyId(user), id);
  }
}
