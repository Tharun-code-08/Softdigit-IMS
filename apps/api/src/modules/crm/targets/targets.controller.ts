import { Body, Controller, Get, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { PerformanceDto, SetTargetsDto, TargetsOfDto } from './targets.dto';
import { TargetsService } from './targets.service';

/** Targets for each month, and who stands where (#1173). Whose line a person sees is decided in `access/crm-access.ts`. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('dashboard')
@Controller('crm')
export class TargetsController {
  constructor(private readonly targets: TargetsService) {}

  @RequirePermission('crm_lead:manage')
  @Get('targets')
  @ApiOperation({ summary: 'The people of one shop with their targets of one month, and those of the month before' })
  of(@CurrentUser() user: RequestUser, @Query() { shopId, month }: TargetsOfDto) {
    return this.targets.of(user, shopId, month);
  }

  @RequirePermission('crm_lead:manage')
  @Put('targets')
  set(@CurrentUser() user: RequestUser, @Body() dto: SetTargetsDto) {
    return this.targets.set(user, dto);
  }

  @RequirePermission('crm_lead:read')
  @Get('performance')
  @ApiOperation({ summary: 'What was reached in a month beside the targets: of oneself, and of the people whose leads one may see' })
  performance(@CurrentUser() user: RequestUser, @Query() { month }: PerformanceDto) {
    return this.targets.performance(user, month);
  }
}
