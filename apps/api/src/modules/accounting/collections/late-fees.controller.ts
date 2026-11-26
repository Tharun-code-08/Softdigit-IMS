import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsOptional, IsUUID } from 'class-validator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { LateFeesService } from './late-fees.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

export class LateFeePreviewDto {
  @ApiPropertyOptional({ description: "Only this shop's invoices" })
  @IsOptional()
  @IsUUID()
  shopId?: string;
}

export class ListLateFeesDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  invoiceId?: string;
}

export class ChargeLateFeesDto {
  @ApiProperty({ type: [String], description: 'Overdue invoices to charge (each only if due a late fee)' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  invoiceIds!: string[];
}

/** Late fees: reading needs accounting:read; charging them (debit notes) needs accounting:post. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Pro and Plus: the everyday accounting a trial does not include. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_standard')
@Controller('accounting/late-fees')
export class LateFeesController {
  constructor(private readonly lateFees: LateFeesService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: 'Late fees charged, newest first' })
  list(@CurrentUser() user: RequestUser, @Query() query: ListLateFeesDto) {
    return this.lateFees.list(requireCompanyId(user), query.invoiceId);
  }

  @RequirePermission('accounting:read')
  @Get('preview')
  @ApiOperation({ summary: 'Overdue invoices and the late fee each would be charged today, or why not' })
  preview(@CurrentUser() user: RequestUser, @Query() query: LateFeePreviewDto) {
    return this.lateFees.preview(user, requireCompanyId(user), query.shopId);
  }

  @RequirePermission('accounting:post')
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @Post()
  @ApiOperation({ summary: 'Charge late fees: a debit note on each invoice named that is due one' })
  charge(@CurrentUser() user: RequestUser, @Body() dto: ChargeLateFeesDto) {
    return this.lateFees.charge(user, requireCompanyId(user), dto.invoiceIds);
  }
}
