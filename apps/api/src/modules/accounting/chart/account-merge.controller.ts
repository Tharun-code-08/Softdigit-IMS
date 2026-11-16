import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsNotEmpty, IsString, IsUUID, MaxLength } from 'class-validator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { AccountMergeService } from './account-merge.service';

export class AccountMergeQueryDto {
  @ApiProperty({ description: 'The account folded away (frozen afterwards)' }) @IsUUID() sourceAccountId!: string;
  @ApiProperty({ description: 'The account that carries on' }) @IsUUID() targetAccountId!: string;
}

export class AccountMergeDto extends AccountMergeQueryDto {
  @ApiProperty({ example: 'Two courier accounts kept by mistake' }) @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

/** Account merge (accounting roadmap 8.2c): the history and the preview need accounting:read; merging, accounting:close. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting/account-merges')
export class AccountMergeController {
  constructor(private readonly merges: AccountMergeService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: 'Accounts merged, newest first' })
  history(@CurrentUser() user: RequestUser) {
    return this.merges.history(requireCompanyId(user));
  }

  @RequirePermission('accounting:read')
  @Get('preview')
  @ApiOperation({ summary: 'What a merge would move and repoint, and what stands in its way (changes nothing)' })
  async preview(@CurrentUser() user: RequestUser, @Query() query: AccountMergeQueryDto) {
    const plan = await this.merges.preview(requireCompanyId(user), query.sourceAccountId, query.targetAccountId);
    const pick = (a: { id: string; code: string; name: string }) => ({ id: a.id, code: a.code, name: a.name });
    return { source: pick(plan.source), target: pick(plan.target), mergeDate: plan.today.toISOString().slice(0, 10), balance: plan.balance, dimensions: plan.balances.length, references: plan.references, blockers: plan.blockers, canMerge: plan.canMerge };
  }

  @RequirePermission('accounting:close')
  @Post()
  @ApiOperation({ summary: 'Folds one account into another: its balance moves by a voucher dated today, its set-up is repointed, it is frozen' })
  merge(@CurrentUser() user: RequestUser, @Body() dto: AccountMergeDto) {
    return this.merges.merge(user, requireCompanyId(user), dto);
  }
}
