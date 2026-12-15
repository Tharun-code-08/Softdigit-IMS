import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformNoReplyMailService } from './platform-no-reply-mail.service';

/**
 * Platform admin: every email sent from the platform address (no-reply@), the platform's own and the workspaces' mail
 * sent as "<Shop> via SoftdigitIMS", and the people it reaches. Full addresses; opening an email or a person and
 * searching for one exact address are audited.
 */
@ApiTags('platform')
@Controller('platform')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 60 } })
export class PlatformNoReplyMailController {
  constructor(private readonly noReply: PlatformNoReplyMailService) {}

  @Get('no-reply-mail')
  @ApiOperation({ summary: 'No-reply mail, newest first: type, status, workspace, date range (within retention), address or subject; counts by status' })
  // Query values are typed `unknown`: typed `string`, the global ValidationPipe would turn a repeated parameter
  // (?q=a&q=b) into "a,b" by itself. The service takes each one only if it was given once (singleValues).
  list(
    @CurrentUser() admin: RequestUser,
    @Query('type') type?: unknown,
    @Query('status') status?: unknown,
    @Query('companyId') companyId?: unknown,
    @Query('from') from?: unknown,
    @Query('to') to?: unknown,
    @Query('q') q?: unknown,
    @Query('template') template?: unknown,
    @Query('cursor') cursor?: unknown,
    @Query('limit') limit?: unknown,
  ) {
    return this.noReply.list(admin, { type, status, companyId, from, to, q, template, cursor, limit });
  }

  @Get('no-reply-mail/:source/:id')
  @ApiOperation({ summary: 'One no-reply email (source system or business): sender, recipients, document, timeline and, where allowed, its text; audited' })
  detail(@CurrentUser() admin: RequestUser, @Param('source') source: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.noReply.detail(admin, source, id);
  }

  @Get('mail-people')
  @ApiOperation({ summary: 'People the platform address reaches: accounts, billing contacts, blocked addresses, customers and suppliers who received no-reply mail' })
  people(@Query('q') q?: unknown, @Query('source') source?: unknown, @Query('companyId') companyId?: unknown, @Query('cursor') cursor?: unknown, @Query('limit') limit?: unknown) {
    return this.noReply.people({ q, source, companyId, cursor, limit });
  }

  @Get('mail-people/:email')
  @ApiOperation({ summary: 'One address: who it is, what blocks it, and the no-reply mail it received; audited' })
  person(@CurrentUser() admin: RequestUser, @Param('email') email: string, @Query('cursor') cursor?: unknown, @Query('limit') limit?: unknown) {
    return this.noReply.person(admin, email, { cursor, limit });
  }
}
