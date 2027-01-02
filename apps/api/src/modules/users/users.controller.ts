import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequireStepUp } from '../../common/auth/step-up';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { SaveKey } from '../../common/decorators/save-key.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CreateUserDto } from './dto/create-user.dto';
import { InviteUserDto } from './dto/invite-user.dto';
import { UpdateRolePermissionsDto } from './dto/update-role-permissions.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UsersService } from './users.service';
import { SetShopAccessDto } from './dto/set-shop-access.dto';
import { UserInvitationsService } from './user-invitations.service';
import { UserShopAccessService } from './user-shop-access.service';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly shopAccess: UserShopAccessService,
    private readonly invitations: UserInvitationsService,
  ) {}

  @RequirePermission('user:manage')
  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.users.list(user);
  }

  @RequireAnyPermission('user:manage', 'roles:manage')
  @Get('roles/list')
  listRoles(@CurrentUser() user: RequestUser) {
    return this.users.listRoles(user);
  }

  @RequirePermission('roles:manage')
  @Patch('roles/:roleName/permissions')
  updateRolePermissions(
    @CurrentUser() user: RequestUser,
    @Param('roleName') roleName: string,
    @Body() dto: UpdateRolePermissionsDto,
  ) {
    return this.users.updateRolePermissions(user, roleName, dto.permissions);
  }

  @RequirePermission('user:manage')
  @RequireStepUp()
  @Post('invite')
  @ApiOperation({ summary: 'Invite somebody by email; with a key, a send again gives the answer of the first one and mails nobody twice' })
  @ApiHeader({ name: 'x-idempotency-key', required: false })
  invite(@CurrentUser() user: RequestUser, @Body() dto: InviteUserDto, @SaveKey() key?: string) {
    return this.users.invite(user, dto, key);
  }

  @RequirePermission('user:manage')
  @Get('invitations')
  @ApiOperation({ summary: 'Who was invited and has not come yet, newest first; invitations to HR are not in it' })
  openInvitations(@CurrentUser() user: RequestUser) {
    return this.invitations.open(user);
  }

  @RequirePermission('user:manage')
  @Delete('invitations/:id')
  @ApiOperation({ summary: 'Cancel an invitation nobody has accepted yet; also after the plan has ended' })
  cancelInvitation(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.invitations.cancel(user, id);
  }

  @RequirePermission('user:manage')
  @Post(':id/switch-off')
  @HttpCode(200)
  @ApiOperation({ summary: 'Shut somebody out of this company at once; also after the plan has ended' })
  switchOff(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.users.switchOff(user, id);
  }

  @RequirePermission('user:manage')
  @RequireStepUp()
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateUserDto) {
    return this.users.create(user, dto);
  }

  /** B6.1b: the shops a shop-scoped person may act in besides their home shop, each with an optional role there. */
  @RequirePermission('user:manage')
  @Get(':id/shop-access')
  getShopAccess(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.shopAccess.get(user, id);
  }

  @RequirePermission('user:manage')
  @Put(':id/shop-access')
  setShopAccess(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: SetShopAccessDto) {
    return this.shopAccess.set(user, id, dto);
  }

  @RequirePermission('user:manage')
  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.users.get(user, id);
  }

  @RequirePermission('user:manage')
  @Patch(':id')
  update(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
    @Headers() headers: Record<string, unknown>,
  ) {
    return this.users.update(user, id, dto, headers);
  }

  @RequirePermission('user:manage')
  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.users.remove(user, id);
  }
}
