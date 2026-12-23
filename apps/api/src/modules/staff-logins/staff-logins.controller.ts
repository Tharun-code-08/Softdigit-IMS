import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { InviteStaffDto, ListStaffLoginsDto } from './staff-logins.dto';
import { StaffLoginsService } from './staff-logins.service';

@ApiTags('staff-logins')
@ApiBearerAuth()
@RequiresModule('employees')
@RequirePermission('employee:write')
@Controller('staff-logins')
export class StaffLoginsController {
  constructor(private readonly logins: StaffLoginsService) {}

  @Get()
  @ApiOperation({ summary: 'Working employees with the state of their HR app login, and what is missing before inviting' })
  list(@CurrentUser() user: RequestUser, @Query() query: ListStaffLoginsDto) {
    return this.logins.list(user, query);
  }

  @Get('available')
  @ApiOperation({ summary: 'Whether this company can invite staff to the HR phone app yet' })
  available(@CurrentUser() user: RequestUser) {
    return this.logins.available(user);
  }

  @Get(':employeeId')
  @ApiOperation({ summary: "One employee's login, also of somebody who has left" })
  one(@CurrentUser() user: RequestUser, @Param('employeeId', new ParseUUIDPipe()) employeeId: string) {
    return this.logins.one(user, employeeId);
  }

  @Post('invite')
  @HttpCode(200)
  @ApiOperation({ summary: 'Invite employees by their mobile number, or invite them again; answers per person' })
  invite(@CurrentUser() user: RequestUser, @Body() dto: InviteStaffDto) {
    return this.logins.invite(user, dto.employeeIds);
  }

  @Post(':employeeId/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel an invitation nobody has accepted yet' })
  cancel(@CurrentUser() user: RequestUser, @Param('employeeId', new ParseUUIDPipe()) employeeId: string) {
    return this.logins.cancel(user, employeeId);
  }

  @Post(':employeeId/reset')
  @HttpCode(200)
  @ApiOperation({ summary: 'Take a joined staff login away from the employee, so they can be invited fresh (the wrong person got it)' })
  reset(@CurrentUser() user: RequestUser, @Param('employeeId', new ParseUUIDPipe()) employeeId: string) {
    return this.logins.reset(user, employeeId);
  }

  @Post(':employeeId/code')
  @HttpCode(200)
  @ApiOperation({ summary: 'Show a one-time code the person types instead of the SMS code (Owner; once, 10 minutes, five tries)' })
  code(@CurrentUser() user: RequestUser, @Param('employeeId', new ParseUUIDPipe()) employeeId: string) {
    return this.logins.showCode(user, employeeId);
  }

  @Post(':employeeId/block')
  @HttpCode(200)
  @ApiOperation({ summary: 'Block a staff login: signed out of this company everywhere, and kept out' })
  block(@CurrentUser() user: RequestUser, @Param('employeeId', new ParseUUIDPipe()) employeeId: string) {
    return this.logins.block(user, employeeId);
  }

  @Post(':employeeId/unblock')
  @HttpCode(200)
  @ApiOperation({ summary: 'Open a blocked staff login again' })
  unblock(@CurrentUser() user: RequestUser, @Param('employeeId', new ParseUUIDPipe()) employeeId: string) {
    return this.logins.unblock(user, employeeId);
  }
}
