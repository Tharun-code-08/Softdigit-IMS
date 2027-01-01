import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { BookingPageDto } from './booking.dto';
import { BookingPagesService } from './booking-pages.service';

const uuid = new ParseUUIDPipe();

/** Pages where customers pick a free time (#1176). Switched on per company. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('booking')
@Controller('crm')
export class BookingController {
  constructor(private readonly pages: BookingPagesService) {}

  @RequirePermission('crm_lead:write')
  @Get('booking-pages')
  list(@CurrentUser() user: RequestUser) {
    return this.pages.list(user);
  }

  @RequirePermission('crm_lead:write')
  @Post('booking-pages')
  add(@CurrentUser() user: RequestUser, @Body() dto: BookingPageDto) {
    return this.pages.add(user, dto);
  }

  @RequirePermission('crm_lead:write')
  @Put('booking-pages/:id')
  change(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: BookingPageDto) {
    return this.pages.change(user, id, dto);
  }

  @RequirePermission('crm_lead:write')
  @Delete('booking-pages/:id')
  remove(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.pages.remove(user, id);
  }
}
