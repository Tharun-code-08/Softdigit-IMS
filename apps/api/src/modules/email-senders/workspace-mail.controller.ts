import { Body, Controller, Get, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { RequestUser } from '../../common/types/request-user';
import { ClaimWorkspaceMailDto, UpdateWorkspaceMailDto } from './dto/workspace-mail.dto';
import { WorkspaceMailService } from './workspace-mail.service';

/**
 * The workspace's address on the platform's mail domain. Reading is open on every plan, so
 * the settings card can say what the address is and which plan includes it; claiming checks
 * the plan and the owner role in the service.
 */
@ApiTags('settings')
@ApiBearerAuth()
@RequiresModule('settings')
@UseGuards(RolesGuard)
@RequirePermission('settings:read')
@Controller('settings/email-notifications/workspace-address')
export class WorkspaceMailController {
  constructor(private readonly workspaceMail: WorkspaceMailService) {}

  @Get()
  overview(@CurrentUser() user: RequestUser) {
    return this.workspaceMail.overview(user);
  }

  @Get('availability')
  availability(@Query('name') name: string) {
    return this.workspaceMail.availability(name ?? '');
  }

  @RequirePermission('settings:write')
  @Post()
  claim(@CurrentUser() user: RequestUser, @Body() dto: ClaimWorkspaceMailDto) {
    return this.workspaceMail.claim(user, dto);
  }

  @RequirePermission('settings:write')
  @Patch()
  update(@CurrentUser() user: RequestUser, @Body() dto: UpdateWorkspaceMailDto) {
    return this.workspaceMail.update(user, dto);
  }
}
