import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages, RequireHrCode } from '../../../common/auth/hr-door.guard';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { OneNameInUsage } from '../../../common/decorators/one-name-in-usage.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { NamedFields, type Checked } from '../../hr-setup/refusals';
import { PayrollSwitchGuard } from '../setup/payroll-switch.guard';
import { ConfirmPayChangeDto, PayChangesAnswerDto, RefusePayChangeDto, type PayChangesDto } from './pay-changes.dto';
import { PayChangesService } from './pay-changes.service';

const DECIDED = 'CHANGE_DECIDED: it is decided already, or a newer change took its place.';

@ApiTags('payroll')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@OneNameInUsage()
@UseGuards(PayrollSwitchGuard)
@ApiResponse({ status: 403, description: 'PAYROLL_OFF: not switched on for the company. OWNER_ONLY. HR_CODE_REQUIRED: for a decision. Or the right is missing.' })
@Controller('payroll/changes')
export class PayChangesController {
  constructor(private readonly changes: PayChangesService) {}

  @RequirePermission('payroll:read')
  @Get()
  @ApiOperation({ summary: 'The changes of pay and accounts that wait for the Owner' })
  @ApiResponse({ status: 200, type: PayChangesAnswerDto })
  list(@CurrentUser() user: RequestUser): Promise<PayChangesDto> {
    return this.changes.list(user);
  }

  @RequirePermission('payroll:manage')
  @RequireHrCode()
  @Post(':id/confirm')
  @HttpCode(200)
  @ApiOperation({ summary: 'Yes: the change is made now, by the same rules as any other. When one of them refuses it, it goes on waiting' })
  @ApiBody({ type: ConfirmPayChangeDto })
  @ApiResponse({ status: 200, type: PayChangesAnswerDto })
  @ApiResponse({ status: 409, description: `${DECIDED} CHANGE_LOOKS_DIFFERENT: other pay changed since it was shown. Or what refuses the change itself, such as BANK_YES_MISSING.` })
  confirm(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(ConfirmPayChangeDto)) { seen }: Checked<ConfirmPayChangeDto>): Promise<PayChangesDto> {
    return this.changes.confirm(user, id, seen ?? null);
  }

  @RequirePermission('payroll:manage')
  @RequireHrCode()
  @Post(':id/refuse')
  @HttpCode(200)
  @ApiOperation({ summary: 'No, with the reason' })
  @ApiBody({ type: RefusePayChangeDto })
  @ApiResponse({ status: 200, type: PayChangesAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  @ApiResponse({ status: 409, description: DECIDED })
  refuse(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(RefusePayChangeDto)) { reason }: Checked<RefusePayChangeDto>): Promise<PayChangesDto> {
    return this.changes.refuse(user, id, reason);
  }
}
