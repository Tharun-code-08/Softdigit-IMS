import { Body, Controller, Header, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../../common/auth/hr-door.guard';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { type Checked, NamedFields } from '../../hr-setup/refusals';
import { PayrollSwitchGuard } from '../setup/payroll-switch.guard';
import { TrialAnswerDto, type TrialDto, WorkOutTrialDto } from './trial.dto';
import { TrialService } from './trial.service';

/** Before the start of the new payroll: one month worked out in its way. */
@ApiTags('payroll')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(PayrollSwitchGuard)
@Controller('payroll/trial')
export class TrialController {
  constructor(private readonly trial: TrialService) {}

  @RequirePermission('payroll:manage')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Post()
  @ApiOperation({ summary: 'Work out a month before the start in the new way, beside the run of before. Nothing is stored' })
  @ApiBody({ type: WorkOutTrialDto })
  @ApiResponse({ status: 200, type: TrialAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  @ApiResponse({ status: 403, description: 'PAYROLL_OFF: not switched on for the company. Or the right is missing.' })
  @ApiResponse({ status: 409, description: 'NOT_A_TRIAL: the new payroll makes the run of this month.' })
  workOut(@CurrentUser() user: RequestUser, @Body(new NamedFields(WorkOutTrialDto)) dto: Checked<WorkOutTrialDto>): Promise<TrialDto> {
    return this.trial.workOut(user, dto);
  }
}
