import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HrPages, RequireHrCode } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HrInvitationDto } from './hr-invitation.dto';
import { HrInvitationsService } from './hr-invitations.service';
import { companyOfOwner, HrRolesService } from './hr-roles.service';

/** Who works for HR, and who sees salaries. For the Owner alone; the service checks it. */
@ApiTags('hr-roles')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@RequirePermission('employee:write')
@Controller('hr-roles')
export class HrRolesController {
  constructor(
    private readonly roles: HrRolesService,
    private readonly invitations: HrInvitationsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Everybody with a paid login: HR or not, sees salaries or not, and what is missing before they can; and the roles that give rights to staff or pay' })
  async list(@CurrentUser() user: RequestUser) {
    const { available, people, roles } = await this.roles.list(user);
    return { available, people, invitations: await this.invitations.open(companyOfOwner(user)), roles };
  }

  @RequireHrCode()
  @Post('invitations')
  @ApiOperation({ summary: 'Invite somebody to work for HR alone, by email; the login takes no paid place' })
  invite(@CurrentUser() user: RequestUser, @Body() dto: HrInvitationDto) {
    return this.invitations.invite(user, dto);
  }

  @Delete('invitations/:id')
  @ApiOperation({ summary: 'Cancel an invitation nobody has accepted yet' })
  cancelInvitation(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.invitations.cancel(user, id);
  }

  @RequireHrCode()
  @Post(':userId/give')
  @HttpCode(200)
  @ApiOperation({ summary: 'Give somebody the HR role beside the role they have' })
  give(@CurrentUser() user: RequestUser, @Param('userId', new ParseUUIDPipe()) userId: string) {
    return this.roles.give(user, userId);
  }

  @Post(':userId/take')
  @HttpCode(200)
  @ApiOperation({ summary: 'Take the HR role away; it ends with the next request. A login for HR alone ends here with it' })
  take(@CurrentUser() user: RequestUser, @Param('userId', new ParseUUIDPipe()) userId: string) {
    return this.roles.take(user, userId);
  }

  @RequireHrCode()
  @Post(':userId/salaries/allow')
  @HttpCode(200)
  @ApiOperation({ summary: 'Let an Admin or an Accountant see salaries; an Admin sees them only' })
  allowSalaries(@CurrentUser() user: RequestUser, @Param('userId', new ParseUUIDPipe()) userId: string) {
    return this.roles.allowSalaries(user, userId);
  }

  @Post(':userId/salaries/refuse')
  @HttpCode(200)
  @ApiOperation({ summary: 'Let somebody see no salaries, whatever their role says' })
  refuseSalaries(@CurrentUser() user: RequestUser, @Param('userId', new ParseUUIDPipe()) userId: string) {
    return this.roles.refuseSalaries(user, userId);
  }
}
