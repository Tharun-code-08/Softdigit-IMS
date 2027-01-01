import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { RequiresPlanFeature } from '../billing/decorators/requires-plan-feature.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ClosePosShiftDto, OpenPosShiftDto } from './dto/pos-shift.dto';
import { PosShiftsService } from './pos-shifts.service';

const uuid = new ParseUUIDPipe();

/** B4b: till shifts. Reading them needs shop:read; opening and closing one needs shop:write, as selling does. With pos:sell alone
 * the service leaves every total out. */
@ApiTags('pos')
@ApiBearerAuth()
@RequiresModule('invoices')
// The point of sale starts at Pro; reads stay open so a company that downgrades still sees its sales.
@RequiresPlanFeature('pos')
@Controller('pos/shifts')
export class PosShiftsController {
  constructor(private readonly shifts: PosShiftsService) {}

  @RequireAnyPermission('shop:read', 'pos:sell')
  @Get()
  list(@CurrentUser() user: RequestUser, @Query('shopId') shopId?: string, @Query('status') status?: string, @Query('date') date?: string) {
    return this.shifts.list(user, { shopId: shopId || undefined, status: status || undefined, date: date || undefined });
  }

  @RequireAnyPermission('shop:read', 'pos:sell')
  @Get(':id')
  detail(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.shifts.detail(user, id);
  }

  @RequireAnyPermission('shop:write', 'pos:sell')
  @Post()
  open(@CurrentUser() user: RequestUser, @Body() dto: OpenPosShiftDto) {
    return this.shifts.open(user, dto);
  }

  @RequireAnyPermission('shop:write', 'pos:sell')
  @Post(':id/close')
  close(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: ClosePosShiftDto) {
    return this.shifts.close(user, id, dto);
  }
}
