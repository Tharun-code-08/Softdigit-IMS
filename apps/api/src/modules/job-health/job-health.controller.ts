import { Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RoleName } from '@prisma/client';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { RequestUser } from '../../common/types/request-user';
import { JobHealthService } from './job-health.service';

/** Admin -> Background jobs (B1.5): org admins. */
@ApiTags('settings')
@ApiBearerAuth()
@RequiresModule('settings')
@UseGuards(RolesGuard)
@Roles(RoleName.OWNER, RoleName.ADMIN)
@Controller('settings/jobs')
export class JobHealthController {
  constructor(private readonly jobs: JobHealthService) {}

  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.jobs.list(user);
  }

  @Post('failures/:id/retry')
  retry(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.jobs.retry(user, id);
  }
}
