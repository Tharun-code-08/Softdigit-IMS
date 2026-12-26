import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HrAttendanceGuard } from '../hr-setup/hr-attendance.guard';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { DecidedManyAnswerDto, DecideManyDto, type DecidedManyDto } from './decide-requests.dto';
import { DecideRequestsService } from './decide-requests.service';

/** Beside the addresses of modules/attendance/approvals.controller.ts: requests of every kind at once. */
@ApiTags('hr-approvals')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrAttendanceGuard)
@RequirePermission('employee:write')
@ApiResponse({ status: 403, description: 'Attendance is not switched on for the company, or the right is missing. With an HR role also: only the Owner and HR decide this.' })
@Controller('hr-approvals')
export class DecideRequestsController {
  constructor(private readonly requests: DecideRequestsService) {}

  @Post('requests/decide')
  @ApiOperation({ summary: 'Say yes or no to requests for leave and for corrections, also while a manager has them. An answer for each' })
  @ApiBody({ type: DecideManyDto })
  @ApiResponse({ status: 201, type: DecidedManyAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong. Nothing was saved. What is wrong with one request stands in its line of the answer.' })
  decide(@CurrentUser() user: RequestUser, @Body(new NamedFields(DecideManyDto)) dto: Checked<DecideManyDto>): Promise<DecidedManyDto> {
    return this.requests.decide(user, dto);
  }
}
