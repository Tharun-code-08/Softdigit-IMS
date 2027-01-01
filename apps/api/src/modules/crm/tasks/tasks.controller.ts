import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { SaveKey } from '../../../common/decorators/save-key.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeatureGuard } from '../setup/crm-feature.guard';
import { AddTaskDto, ChangeTaskDto, TaskListDto } from './tasks.dto';
import { TasksService } from './tasks.service';

const uuid = new ParseUUIDPipe();

/** Tasks (#1171). Who sees which is decided in `access/crm-access.ts`. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@Controller('crm')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @RequirePermission('crm_lead:read')
  @Get('tasks')
  list(@CurrentUser() user: RequestUser, @Query() query: TaskListDto) {
    return this.tasks.list(user, query);
  }

  @RequirePermission('crm_lead:write')
  @Post('tasks')
  add(@CurrentUser() user: RequestUser, @Body() dto: AddTaskDto, @SaveKey() key?: string) {
    return this.tasks.add(user, dto, key);
  }

  @RequirePermission('crm_lead:write')
  @Patch('tasks/:id')
  change(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: ChangeTaskDto, @SaveKey() key?: string) {
    return this.tasks.change(user, id, dto, key);
  }

  @RequirePermission('crm_lead:write')
  @Delete('tasks/:id')
  remove(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.tasks.remove(user, id);
  }

  @RequirePermission('crm_lead:read')
  @Get('shops/:id/staff')
  @ApiOperation({ summary: 'Who can be given a task or named in a comment' })
  staff(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.tasks.staff(user, id);
  }
}
