import { Body, Controller, Get, HttpCode, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { AddReleaseDto, MinVersionsDto, PagerSettingsDto, PhoneSwitchesDto } from './platform-ops.dto';
import { PlatformMonitoringService } from './platform-monitoring.service';

/** Release 12 (never miss a problem): on-call paging, scheduled jobs, releases and backups. */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform/ops')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 60 } })
export class PlatformMonitoringController {
  constructor(private readonly monitoring: PlatformMonitoringService) {}

  @Get('pager')
  @ApiOperation({ summary: 'Who is paged for critical alerts, how often it repeats, and which channels can send' })
  pager() {
    return this.monitoring.pagerView();
  }

  @Put('pager')
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Set the on-call contacts and repeat interval, with a reason' })
  setPager(@CurrentUser() admin: RequestUser, @Body() dto: PagerSettingsDto) {
    return this.monitoring.setPager(admin, dto);
  }

  @Post('pager/test')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 3 } })
  @ApiOperation({ summary: 'Send a test page on every channel to the saved contacts' })
  testPager(@CurrentUser() admin: RequestUser) {
    return this.monitoring.testPager(admin);
  }

  @Get('schedules')
  @ApiOperation({ summary: 'Every repeating job: when it runs, its next run, and how its last run went' })
  schedules() {
    return this.monitoring.schedules();
  }

  @Get('releases')
  @ApiOperation({ summary: 'Releases, last backup and restore drill, phone app versions, minimum versions, heartbeat and sites' })
  releases() {
    return this.monitoring.releasesView();
  }

  @Post('releases')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Record a release by hand (phone, desktop, or a deploy without APP_VERSION), with notes' })
  addRelease(@CurrentUser() admin: RequestUser, @Body() dto: AddReleaseDto) {
    return this.monitoring.addRelease(admin, dto);
  }

  @Put('min-versions')
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Set the lowest app versions still served (empty for none), with a reason' })
  setMinVersions(@CurrentUser() admin: RequestUser, @Body() dto: MinVersionsDto) {
    return this.monitoring.setMinVersions(admin, dto);
  }

  @Put('phone-switches')
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Set which sections of the phone app are off, for every build or below a version, with a reason' })
  setPhoneSwitches(@CurrentUser() admin: RequestUser, @Body() dto: PhoneSwitchesDto) {
    return this.monitoring.setPhoneSwitches(admin, dto);
  }
}
