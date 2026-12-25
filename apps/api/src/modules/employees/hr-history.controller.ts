import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ListHrHistoryDto } from './hr-history.dto';
import { HrHistoryService } from './hr-history.service';

@ApiTags('hr-history')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@Controller('hr-history')
export class HrHistoryController {
  constructor(private readonly history: HrHistoryService) {}

  @RequirePermission('employee:write')
  @Get()
  @ApiOperation({ summary: 'Changes to staff, logins, pay, shops, shifts, roster, holidays, attendance, leave, settings and departments, newest first; pay and bank data only with the right to them' })
  list(@CurrentUser() user: RequestUser, @Query() query: ListHrHistoryDto) {
    return this.history.list(user, query);
  }
}
