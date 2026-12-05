import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ReasonedChangeDto } from '../platform/platform-change.dto';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformCommunicationsService } from './platform-communications.service';
import { WorkspaceMailService } from './workspace-mail.service';

const uuid = new ParseUUIDPipe();

/**
 * Platform admin: the workspaces that send from a Softdigit address, with their recent
 * delivery counts, and pausing or resuming one. An address is also paused automatically when
 * its bounces or spam complaints pass WORKSPACE_MAIL_PAUSE; resuming is always a person's call.
 */
@ApiTags('platform')
@Controller('platform/workspace-mail')
@UseGuards(PlatformAdminGuard)
export class PlatformWorkspaceMailController {
  constructor(
    private readonly workspaceMail: WorkspaceMailService,
    private readonly comms: PlatformCommunicationsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Workspace addresses with their status and last 7 days of delivery counts' })
  list() {
    return this.workspaceMail.listForPlatform();
  }

  @Post(':companyId/pause')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: "Pause sending from a workspace's address (the owner sees the reason); audited" })
  pause(@Param('companyId', uuid) companyId: string, @Body() dto: ReasonedChangeDto, @CurrentUser() actor: RequestUser) {
    return this.comms.setWorkspaceMail(actor, companyId, true, dto.reason.trim(), dto.requestId);
  }

  @Post(':companyId/resume')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Resume a paused workspace address and reset its delivery counts; audited' })
  resume(@Param('companyId', uuid) companyId: string, @Body() dto: ReasonedChangeDto, @CurrentUser() actor: RequestUser) {
    return this.comms.setWorkspaceMail(actor, companyId, false, dto.reason.trim(), dto.requestId);
  }
}
