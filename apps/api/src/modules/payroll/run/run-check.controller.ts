import { Controller, Get, Header, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../../common/auth/hr-door.guard';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { OneNameInUsage } from '../../../common/decorators/one-name-in-usage.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { PayrollService } from '../payroll.service';
import { PayrollSwitchGuard } from '../setup/payroll-switch.guard';
import { RunCheckAnswerDto, type RunCheckDto } from './run-check.dto';

/** What somebody reads before a run of the new payroll is sent for review, and before the yes to it. */
@ApiTags('payroll')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
// Its own name would tell of a run in draft or in review that stands in no list.
@OneNameInUsage('PayrollController')
@UseGuards(PayrollSwitchGuard)
@Controller('payroll/runs/:id/check')
export class RunCheckController {
  constructor(private readonly payroll: PayrollService) {}

  @RequirePermission('payroll:read')
  @Header('Cache-Control', 'no-store')
  @Get()
  @ApiOperation({ summary: 'What has to be put right before this run is sent for review, and what somebody has to look at, of now' })
  @ApiResponse({ status: 200, type: RunCheckAnswerDto })
  @ApiResponse({ status: 403, description: 'PAYROLL_OFF: not switched on for the company. Or the right is missing.' })
  @ApiResponse({ status: 404, description: 'No such run of the company.' })
  @ApiResponse({ status: 409, description: 'RUN_IS_SIMPLE: a run of the payroll of before. RUN_STATUS_CHANGED: it is approved.' })
  check(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<RunCheckDto> {
    return this.payroll.checkRun(user, id);
  }
}
