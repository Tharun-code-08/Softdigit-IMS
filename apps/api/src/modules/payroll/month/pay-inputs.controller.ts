import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../../common/auth/hr-door.guard';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { OneNameInUsage } from '../../../common/decorators/one-name-in-usage.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { NamedFields, type Checked } from '../../hr-setup/refusals';
import { PayrollSwitchGuard } from '../setup/payroll-switch.guard';
import { NewPayInputDto, PayInputAnswerDto, PayInputsAnswerDto, PayInputsQuery, type PayInputDto, type PayInputsDto } from './pay-inputs.dto';
import { PayInputsService } from './pay-inputs.service';

const FIELD = 'details.field names the field that is wrong.';
const STATE = 'NOT_IN_RUN: the person is not in the run of the month. RUN_NOT_DRAFT: the run of the month is past the draft. CHANGED_MEANWHILE: details.by and details.at say who changed the number and when.';

@ApiTags('payroll')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
// Its own name would tell that somebody types for a run that stands in no list.
@OneNameInUsage('PayrollController')
@UseGuards(PayrollSwitchGuard)
@ApiResponse({ status: 403, description: 'PAYROLL_OFF: not switched on for the company. PAY_HIDDEN: only the Owner sees this pay. OWN_RECORD: for changes. Or the right is missing.' })
@Controller('payroll/inputs')
export class PayInputsController {
  constructor(private readonly inputs: PayInputsService) {}

  @RequirePermission('payroll:read')
  @Get()
  @ApiOperation({ summary: 'What is typed for each person and a month of the new payroll, and what can be' })
  @ApiQuery({ name: 'month', example: '2027-01' })
  @ApiQuery({ name: 'ownerOnly', enum: ['true'], required: false, description: "The people of the Owner's own run. For the Owner alone" })
  @ApiQuery({ name: 'runId', format: 'uuid', required: false, description: 'A leaver or an extra run: only its people, and what is typed for it' })
  @ApiResponse({ status: 200, type: PayInputsAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 403, description: "OWNER_ONLY: somebody else asks for the Owner's own run." })
  @ApiResponse({ status: 409, description: 'NOT_STARTED' })
  list(@CurrentUser() user: RequestUser, @Query(new NamedFields(PayInputsQuery)) { month, ownerOnly, runId }: Checked<PayInputsQuery>): Promise<PayInputsDto> {
    return this.inputs.list(user, month, ownerOnly === 'true', runId);
  }

  @RequirePermission('payroll:manage')
  @Post()
  @ApiOperation({ summary: 'Type days, hours, an earning, a deduction, arrears, income tax, a court order or missed PF for a person and a month, or hold the salary, with a reason. A number takes the place of the one before' })
  @ApiBody({ type: NewPayInputDto })
  @ApiResponse({ status: 201, type: PayInputAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 404, description: 'No such person in the company.' })
  @ApiResponse({ status: 409, description: `NOT_STARTED. ${STATE} OLD_PART, PART_NOT_SET: the pay part cannot be used. ALREADY_TYPED: PF of that earlier month is typed for this month. ALREADY_HELD: the salary of the month is held. KEY_USED: the key came with something else before.` })
  add(@CurrentUser() user: RequestUser, @Body(new NamedFields(NewPayInputDto)) dto: Checked<NewPayInputDto>): Promise<PayInputDto> {
    return this.inputs.add(user, dto);
  }

  @RequirePermission('payroll:manage')
  @Delete(':id')
  @ApiOperation({ summary: 'Take something out again. Asked for twice it is done once' })
  @ApiResponse({ status: 200, description: '{ ok: true }' })
  @ApiResponse({ status: 404, description: 'Nothing like this was typed in the company.' })
  @ApiResponse({ status: 409, description: STATE })
  takeOut(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<{ ok: true }> {
    return this.inputs.takeOut(user, id);
  }
}
