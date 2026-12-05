import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ReasonedChangeDto } from '../platform/platform-change.dto';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformCommunicationsService } from './platform-communications.service';

/**
 * Platform admin: the addresses that get no platform mail but security mail, because they
 * bounced or reported spam (email plan slice 7), and taking a bounced one off the list once the
 * person says the mailbox works again. Complaints stay (release 7). Removal is audited.
 */
@ApiTags('platform')
@Controller('platform/email-suppressions')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 60 } })
export class PlatformEmailSuppressionsController {
  constructor(private readonly comms: PlatformCommunicationsService) {}

  @Get()
  @ApiOperation({ summary: 'Suppressed addresses with reason, source and date, newest first (optionally filtered by part of the address)' })
  list(@Query('q') q?: string) {
    return this.comms.suppressions(q);
  }

  @Post(':email/remove')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Take a bounced address off the list (complaints cannot be removed); audited' })
  remove(@CurrentUser() admin: RequestUser, @Param('email') email: string, @Body() dto: ReasonedChangeDto) {
    return this.comms.removeSuppression(admin, email, dto.reason, dto.requestId);
  }
}
