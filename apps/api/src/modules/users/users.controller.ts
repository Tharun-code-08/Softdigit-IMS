import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CreateUserDto } from './dto/create-user.dto';
import { InviteUserDto } from './dto/invite-user.dto';
import { UpdateRolePermissionsDto } from './dto/update-role-permissions.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UsersService } from './users.service';
import { SetShopAccessDto } from './dto/set-shop-access.dto';
import { UserShopAccessService } from './user-shop-access.service';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly shopAccess: UserShopAccessService,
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
  @Post('invite')
  invite(@CurrentUser() user: RequestUser, @Body() dto: InviteUserDto) {
    return this.users.invite(user, dto);
  }

  @RequirePermission('user:manage')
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
  ) {
    return this.users.update(user, id, dto);
  }

  @RequirePermission('user:manage')
  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.users.remove(user, id);
  }
}
