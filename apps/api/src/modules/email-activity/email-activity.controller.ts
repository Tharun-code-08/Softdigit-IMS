import { Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { RequestUser } from '../../common/types/request-user';
import { EmailActivityQueryDto } from './email-activity.dto';
import { EmailActivityService } from './email-activity.service';

/** Communication -> Email activity: org admins, like the email settings and the older email log. */
@ApiTags('communication')
@ApiBearerAuth()
@RequiresModule('settings')
@UseGuards(RolesGuard)
@RequirePermission('audit_log:read')
@Controller('email-activity')
export class EmailActivityController {
  constructor(private readonly activity: EmailActivityService) {}

  @Get()
  @ApiOperation({ summary: "The workspace's email to customers and suppliers, newest first, with filters and paging" })
  list(@CurrentUser() user: RequestUser, @Query() query: EmailActivityQueryDto) {
    return this.activity.list(user, query);
  }

  @Get('blocked')
  @ApiOperation({ summary: 'Addresses the workspace no longer sends to (bounced or reported earlier)' })
  blocked(@CurrentUser() user: RequestUser) {
    return this.activity.blocked(user);
  }

  @RequirePermission('settings:write')
  @Delete('blocked/:id')
  @ApiOperation({ summary: 'Let mail go to a blocked address again' })
  unblock(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.activity.unblock(user, id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One email: its content, delivery steps and any error' })
  detail(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.activity.detail(user, id);
  }

  @RequirePermission('settings:write')
  @Post(':id/retry')
  @ApiOperation({ summary: 'Try a failed email again with what was stored' })
  retry(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.activity.retry(user, id);
  }
}
