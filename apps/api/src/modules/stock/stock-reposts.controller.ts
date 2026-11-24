import { Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { StockRepostStatus } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { StockRepostService } from './stock-repost.service';

export class ListStockRepostsDto {
  @ApiPropertyOptional({ enum: StockRepostStatus })
  @IsOptional()
  @IsEnum(StockRepostStatus)
  status?: StockRepostStatus;
}

/** B3.6: stock reposts after earlier-dated movements. Read by accountants and inventory health; run by those who close periods or manage the company. */
@ApiTags('stock-reposts')
@ApiBearerAuth()
@Controller('stock-reposts')
export class StockRepostsController {
  constructor(private readonly reposts: StockRepostService) {}

  @RequireAnyPermission('accounting:read', 'inventory:health:view')
  @Get()
  list(@CurrentUser() user: RequestUser, @Query() query: ListStockRepostsDto) {
    return this.reposts.list(user.companyId!, query.status);
  }

  /** Processes the waiting requests now, instead of at the next scheduled run. */
  @RequireAnyPermission('accounting:close', 'company:write')
  @Post('run')
  run(@CurrentUser() user: RequestUser) {
    return this.reposts.runPending(user.companyId!, user.id);
  }

  @RequireAnyPermission('accounting:close', 'company:write')
  @Post(':id/retry')
  retry(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.reposts.retry(user.companyId!, id);
  }
}
