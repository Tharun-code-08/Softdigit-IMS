import { Controller, Get, Header, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HrPeopleGuard } from '../hr-setup/hr-people.guard';
import { SetupListAnswerDto, type SetupLineDto } from './setup-list.dto';
import { SetupListService } from './setup-list.service';

@ApiTags('hr-setup-list')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrPeopleGuard)
@Controller('hr-setup-list')
export class SetupListController {
  constructor(private readonly setupList: SetupListService) {}

  @RequirePermission('employee:write')
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'What HR has entered and what is still missing, worked out at this moment' })
  @ApiResponse({ status: 200, type: SetupListAnswerDto })
  @ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON, or the right is missing. With an HR role only the Owner and HR see it.' })
  list(@CurrentUser() user: RequestUser): Promise<SetupLineDto[]> {
    return this.setupList.list(user);
  }
}
