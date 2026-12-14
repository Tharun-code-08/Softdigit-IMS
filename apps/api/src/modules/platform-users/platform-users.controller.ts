import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PlatformStepUpGuard, RequirePlatformStepUp } from '@/common/auth/platform-step-up';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformSupportAccessService } from './platform-support-access.service';
import { EndSupportSessionDto, ListSupportSessionsQueryDto, ListUsersQueryDto, RequestSupportSessionDto, ResetMfaDto, UserActionDto } from './platform-users.dto';
import { PlatformUsersService } from './platform-users.service';

/**
 * The cross-tenant user directory, account recovery and support access in the Control Center. Platform admins only.
 * Every change needs a reason and a per-dialog requestId and is audited.
 */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 120 } })
export class PlatformUsersController {
  constructor(
    private readonly users: PlatformUsersService,
    private readonly support: PlatformSupportAccessService,
  ) {}

  @Get('users')
  @Throttle({ global: { ttl: 60_000, limit: 60 } })
  @ApiOperation({ summary: 'Search people across every tenant by name or email' })
  list(@Query() query: ListUsersQueryDto) {
    return this.users.list(query);
  }

  @Get('users/:userId')
  @ApiOperation({ summary: 'One person: memberships and roles, two-step status, open sessions (audited)' })
  detail(@CurrentUser() admin: RequestUser, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.users.detail(userId, admin);
  }

  @Post('users/:userId/unlock')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Clear a sign-in lockout' })
  unlock(@CurrentUser() admin: RequestUser, @Param('userId', ParseUUIDPipe) userId: string, @Body() dto: UserActionDto) {
    return this.users.unlock(userId, admin, dto);
  }

  @Post('users/:userId/mfa/reset')
  @HttpCode(200)
  @RequirePlatformStepUp()
  @UseGuards(PlatformStepUpGuard)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Remove the authenticator and backup codes, end every session; enrolment is asked for at the next sign-in' })
  resetMfa(@CurrentUser() admin: RequestUser, @Param('userId', ParseUUIDPipe) userId: string, @Body() dto: ResetMfaDto) {
    return this.users.resetMfa(userId, admin, dto);
  }

  @Post('users/:userId/sessions/end')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'End every session of this person, in every company; access tokens stop at once' })
  endSessions(@CurrentUser() admin: RequestUser, @Param('userId', ParseUUIDPipe) userId: string, @Body() dto: UserActionDto) {
    return this.users.endSessions(userId, admin, dto);
  }

  @Get('support-sessions')
  @ApiOperation({ summary: 'Support sessions across tenants' })
  listSupport(@CurrentUser() admin: RequestUser, @Query() query: ListSupportSessionsQueryDto) {
    return this.support.list(admin, query);
  }

  @Get('support-sessions/:id')
  @ApiOperation({ summary: 'One support session and the reads recorded during it' })
  supportDetail(@CurrentUser() admin: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.support.detail(admin, id);
  }

  @Post('support-sessions')
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Ask a tenant for read-only support access (their administrator approves it)' })
  requestSupport(@CurrentUser() admin: RequestUser, @Body() dto: RequestSupportSessionDto) {
    return this.support.request(admin, dto);
  }

  @Post('support-sessions/:id/end')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'End any open support session' })
  endSupport(@CurrentUser() admin: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EndSupportSessionDto) {
    return this.support.end(admin, id, dto.reason);
  }
}
