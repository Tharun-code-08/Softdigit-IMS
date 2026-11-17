import { Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { RequestUser } from '../../common/types/request-user';
import { JobHealthService } from './job-health.service';

/** Admin -> Background jobs (B1.5): org admins. */
@ApiTags('settings')
@ApiBearerAuth()
@RequiresModule('settings')
@UseGuards(RolesGuard)
@RequirePermission('audit_log:read')
@Controller('settings/jobs')
export class JobHealthController {
  constructor(private readonly jobs: JobHealthService) {}

  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.jobs.list(user);
  }

  @RequirePermission('settings:write')
  @Post('failures/:id/retry')
  retry(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.jobs.retry(user, id);
  }
}
