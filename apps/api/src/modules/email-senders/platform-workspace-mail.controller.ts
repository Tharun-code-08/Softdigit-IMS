import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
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
  constructor(private readonly workspaceMail: WorkspaceMailService) {}

  @Get()
  @ApiOperation({ summary: 'Workspace addresses with their status and last 7 days of delivery counts' })
  list() {
    return this.workspaceMail.listForPlatform();
  }

  @Post(':companyId/pause')
  @HttpCode(200)
  @ApiOperation({ summary: "Pause sending from a workspace's address" })
  async pause(@Param('companyId', uuid) companyId: string, @Body() body: { reason?: string }, @CurrentUser() actor: RequestUser) {
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (!reason) throw new BadRequestException('Say why the address is being paused; the workspace owner sees it.');
    const paused = await TenantContext.runWithSystemAccess(() => this.workspaceMail.suspend(companyId, `${reason} (paused by ${actor.email})`));
    if (!paused) throw new NotFoundException('This workspace has no active address.');
    return { ok: true, status: 'SUSPENDED' };
  }

  @Post(':companyId/resume')
  @HttpCode(200)
  @ApiOperation({ summary: "Resume a paused workspace address and reset its delivery counts" })
  async resume(@Param('companyId', uuid) companyId: string) {
    const resumed = await TenantContext.runWithSystemAccess(() => this.workspaceMail.resume(companyId));
    if (!resumed) throw new NotFoundException('This workspace has no paused address.');
    return { ok: true, status: 'ACTIVE' };
  }
}
