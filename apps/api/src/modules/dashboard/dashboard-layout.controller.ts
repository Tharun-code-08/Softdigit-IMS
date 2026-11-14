import { Body, Controller, Get, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { DashboardLayoutService } from './dashboard-layout.service';
import { RequiresModule } from '../../common/config/requires-module.decorator';

@RequiresModule('dashboard')
@Controller('dashboard/layout')
export class DashboardLayoutController {
  constructor(private readonly layouts: DashboardLayoutService) {}
  @Get()
  @RequirePermission('report:view')
  get(@CurrentUser() user: RequestUser) { return this.layouts.get(user); }
  @Get('resolved')
  @RequirePermission('report:view')
  resolved(@CurrentUser() user: RequestUser) { return this.layouts.resolveForUser(user); }
  @Put('draft')
  @RequirePermission('report:view')
  saveDraft(@CurrentUser() user: RequestUser, @Body() body: unknown) { return this.layouts.saveDraft(user, body); }
  @Post('publish')
  @RequirePermission('report:view')
  publish(@CurrentUser() user: RequestUser) { return this.layouts.publish(user); }
  @Post('rollback')
  @RequirePermission('report:view')
  rollback(@CurrentUser() user: RequestUser, @Query('version', ParseIntPipe) version: number) { return this.layouts.rollback(user, version); }
  @Put('preferences')
  @RequirePermission('report:view')
  preferences(@CurrentUser() user: RequestUser, @Body() body: unknown) { return this.layouts.savePreferences(user, body); }
}
