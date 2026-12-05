import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformCommunicationsService } from './platform-communications.service';

/** Platform admin: the email delivery log (Control Center release 7). No message body is stored or shown. */
@ApiTags('platform')
@Controller('platform/email-deliveries')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 60 } })
export class PlatformEmailDeliveriesController {
  constructor(private readonly comms: PlatformCommunicationsService) {}

  @Get()
  @ApiOperation({ summary: 'Document emails by delivery status (recipients masked unless searched exactly), and platform mail counts by template' })
  list(@Query('status') status?: string, @Query('days') days?: string, @Query('q') q?: string, @Query('cursor') cursor?: string) {
    return this.comms.deliveries({ status, days: days ? Number(days) : undefined, q, cursor });
  }
}
