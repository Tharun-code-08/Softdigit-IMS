import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformCommunicationsService } from './platform-communications.service';

/** Platform admin: the email delivery logs (Control Center release 7): workspaces' mail, and the platform's own. No message body is shown. */
@ApiTags('platform')
@Controller('platform/email-deliveries')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 60 } })
export class PlatformEmailDeliveriesController {
  constructor(private readonly comms: PlatformCommunicationsService) {}

  @Get()
  @ApiOperation({ summary: "Business mail by delivery status (scope=business, the default), or the platform's own mail (scope=system); recipients masked unless searched exactly" })
  list(@Query('scope') scope?: string, @Query('status') status?: string, @Query('days') days?: string, @Query('q') q?: string, @Query('cursor') cursor?: string) {
    return this.comms.deliveries({ scope, status, days: days ? Number(days) : undefined, q, cursor });
  }
}
