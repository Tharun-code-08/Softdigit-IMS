import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { CreateSupportSessionDto, SupportSessionDecisionDto, SupportSessionListDto } from './dto/support-session.dto';
import { SupportSessionService } from './support-session.service';

@ApiTags('support-access')
@ApiBearerAuth()
@Controller('support-sessions')
export class SupportSessionController {
  constructor(private readonly sessions: SupportSessionService) {}

  /** Platform staff may only request a purpose-bound access window. */
  @Post()
  @UseGuards(PlatformAdminGuard)
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateSupportSessionDto) {
    return this.sessions.request(user, dto);
  }

  /** Tenant administrators review only their own tenant's sessions. */
  @Get()
  @RequirePermission('user:view')
  list(@CurrentUser() user: RequestUser, @Query() query: SupportSessionListDto) {
    return this.sessions.listForTenant(user, query.page, query.limit);
  }

  @Post(':id/approve')
  @RequirePermission('user:manage')
  approve(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.sessions.approve(user, id);
  }

  @Post(':id/reject')
  @RequirePermission('user:manage')
  reject(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SupportSessionDecisionDto) {
    return this.sessions.reject(user, id, dto.reason);
  }

  @Post(':id/revoke')
  @RequirePermission('user:manage')
  revoke(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SupportSessionDecisionDto) {
    return this.sessions.revoke(user, id, dto.reason);
  }
}
