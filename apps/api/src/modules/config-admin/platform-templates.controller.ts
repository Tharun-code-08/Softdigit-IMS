import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PLATFORM_CONFIG_RATE_LIMIT } from './config-admin.controller';
import { ConfigAdminService } from './config-admin.service';

@ApiTags('platform')
@Controller('platform/templates')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: PLATFORM_CONFIG_RATE_LIMIT } })
export class PlatformTemplatesController {
  constructor(private readonly admin: ConfigAdminService) {}

  @Get()
  @ApiOperation({ summary: "Industry templates that can be loaded into a company's drafts" })
  list() {
    return this.admin.listTemplates();
  }
}
