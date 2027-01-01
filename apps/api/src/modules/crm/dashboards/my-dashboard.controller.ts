import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayUnique, IsArray, IsString, MaxLength, ValidateIf } from 'class-validator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { MyDashboardService } from './my-dashboard.service';

class MyDashboardDto {
  @ApiProperty({ nullable: true, type: [String], description: 'In their order: "statuses", "team", a report key, or "saved:<id>" of a saved report. Null goes back to the company\'s dashboard' })
  @ValidateIf((_, value) => value !== null) @IsArray() @ArrayMaxSize(60) @ArrayUnique() @IsString({ each: true }) @MaxLength(60, { each: true }) boxes!: string[] | null;
}

/** One's own dashboard. Each person reads and changes only theirs. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('dashboard')
@Controller('crm/my-dashboard')
export class MyDashboardController {
  constructor(private readonly dashboards: MyDashboardService) {}

  @RequirePermission('crm_lead:read')
  @Get()
  @ApiOperation({ summary: 'The boxes this person chose for themselves, or null for the company\'s dashboard' })
  get(@CurrentUser() user: RequestUser) {
    return this.dashboards.get(user);
  }

  @RequirePermission('crm_lead:read')
  @Put()
  set(@CurrentUser() user: RequestUser, @Body() { boxes }: MyDashboardDto) {
    return this.dashboards.set(user, boxes);
  }
}
