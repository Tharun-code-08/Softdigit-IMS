import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformMailPeopleService } from './platform-mail-people.service';
import { PlatformNoReplyMailService, type NoReplyQuery } from './platform-no-reply-mail.service';

/** Platform admin: every email sent from the platform address, with full recipients. */
@ApiTags('platform')
@Controller('platform/no-reply-mail')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 60 } })
export class PlatformNoReplyMailController {
  constructor(private readonly mail: PlatformNoReplyMailService) {}

  @Get()
  @ApiOperation({ summary: 'Mail from the platform address, newest first, with the count of each status' })
  list(@CurrentUser() admin: RequestUser, @Query() query: NoReplyQuery) {
    return this.mail.list(admin, query);
  }

  @Get(':source/:id')
  @ApiOperation({ summary: 'One email with its text where it may be shown; audited' })
  detail(@CurrentUser() admin: RequestUser, @Param('source') source: string, @Param('id') id: string) {
    return this.mail.detail(admin, source, id);
  }
}

/** Platform admin: who the platform address mails. */
@ApiTags('platform')
@Controller('platform/mail-people')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 60 } })
export class PlatformMailPeopleController {
  constructor(private readonly people: PlatformMailPeopleService) {}

  @Get()
  @ApiOperation({ summary: 'Addresses the platform knows: accounts, billing contacts, suppressed and mailed' })
  list(@CurrentUser() admin: RequestUser, @Query('q') q?: string, @Query('filter') filter?: string, @Query('cursor') cursor?: string) {
    return this.people.list(admin, { q, filter, cursor });
  }

  @Get(':email')
  @ApiOperation({ summary: 'One address and the mail it was sent; audited' })
  person(@CurrentUser() admin: RequestUser, @Param('email') email: string, @Query('cursor') cursor?: string) {
    return this.people.person(admin, email, cursor);
  }
}
