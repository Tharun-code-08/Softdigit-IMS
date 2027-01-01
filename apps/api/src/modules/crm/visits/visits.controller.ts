import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { AddVisitDto, ChangeVisitDto, CheckInDto, CheckOutDto, VisitListDto, VisitOrderDto } from './visits.dto';
import { VisitsService } from './visits.service';

const uuid = new ParseUUIDPipe();

/** Visits at customers (#1176), for the website and a phone. Who sees which is decided in `access/crm-access.ts`. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('visits')
@Controller('crm')
export class VisitsController {
  constructor(private readonly visits: VisitsService) {}

  @RequirePermission('crm_lead:read')
  @Get('visits')
  @ApiOperation({ summary: 'The visits of some days, today and one\'s own unless asked otherwise' })
  list(@CurrentUser() user: RequestUser, @Query() query: VisitListDto) {
    return this.visits.list(user, query);
  }

  @RequirePermission('crm_lead:write')
  @Post('visits')
  add(@CurrentUser() user: RequestUser, @Body() dto: AddVisitDto) {
    return this.visits.add(user, dto);
  }

  @RequirePermission('crm_lead:write')
  @Post('visits/order')
  @HttpCode(200)
  order(@CurrentUser() user: RequestUser, @Body() dto: VisitOrderDto) {
    return this.visits.order(user, dto);
  }

  @RequirePermission('crm_lead:write')
  @Patch('visits/:id')
  change(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: ChangeVisitDto) {
    return this.visits.change(user, id, dto);
  }

  @RequirePermission('crm_lead:write')
  @Delete('visits/:id')
  remove(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.visits.remove(user, id);
  }

  @RequirePermission('crm_lead:write')
  @Post('visits/:id/check-in')
  @HttpCode(200)
  @ApiOperation({ summary: 'Arrived. Sent twice, the first one counts' })
  checkIn(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: CheckInDto) {
    return this.visits.checkIn(user, id, dto);
  }

  @RequirePermission('crm_lead:write')
  @Post('visits/:id/check-out')
  @HttpCode(200)
  @ApiOperation({ summary: 'Left, with what came of it and what is next' })
  checkOut(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: CheckOutDto) {
    return this.visits.checkOut(user, id, dto);
  }
}
