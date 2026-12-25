import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages, RequireHrCode } from '../../../common/auth/hr-door.guard';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { NamedFields, type Checked } from '../../hr-setup/refusals';
import { VersionQuery } from '../setup/pay-setup.dto';
import { PayrollSwitchGuard } from '../setup/payroll-switch.guard';
import { BankAccountsAnswerDto, NewBankAccountDto, type BankAccountsDto } from './bank-accounts.dto';
import { BankAccountsService } from './bank-accounts.service';

const MEANWHILE = 'CHANGED_MEANWHILE: details.by and details.at say who changed the person and when.';
const Id = () => Param('id', new ParseUUIDPipe());

@ApiTags('payroll')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(PayrollSwitchGuard)
@ApiResponse({ status: 403, description: 'PAYROLL_OFF: not switched on for the company. PAY_HIDDEN: only the Owner sees this person. PEOPLE_READ_ONLY, OWN_RECORD, HR_CODE_REQUIRED: on a change. Or the right is missing.' })
@ApiResponse({ status: 404, description: 'NOT_FOUND: no such employee in the company.' })
@Controller('payroll/employees/:id/bank-accounts')
export class BankAccountsController {
  constructor(private readonly accounts: BankAccountsService) {}

  @RequirePermission('employee:private')
  @Get()
  @ApiOperation({ summary: 'The bank account and the UPI ID of an employee from which day on' })
  @ApiResponse({ status: 200, type: BankAccountsAnswerDto })
  of(@CurrentUser() user: RequestUser, @Id() employeeId: string): Promise<BankAccountsDto> {
    return this.accounts.of(user, employeeId);
  }

  @RequirePermission('employee:write', 'employee:private')
  @RequireHrCode()
  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: 'Enter another bank account or UPI ID from a day on, or none' })
  @ApiBody({ type: NewBankAccountDto })
  @ApiResponse({ status: 200, type: BankAccountsAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong. Nothing was saved.' })
  @ApiResponse({ status: 409, description: `BANK_YES_MISSING. ${MEANWHILE}` })
  @ApiResponse({ status: 503, description: 'The server has no key to encrypt numbers with, or an old number of this person is not encrypted yet.' })
  add(@CurrentUser() user: RequestUser, @Id() employeeId: string, @Body(new NamedFields(NewBankAccountDto)) dto: Checked<NewBankAccountDto>): Promise<BankAccountsDto> {
    return this.accounts.add(user, employeeId, dto);
  }

  @RequirePermission('employee:write', 'employee:private')
  @RequireHrCode()
  @Delete(':lineId')
  @ApiOperation({ summary: 'Take back an account that has not started. The one before it stays in use' })
  @ApiQuery({ name: 'version', type: 'integer' })
  @ApiResponse({ status: 200, type: BankAccountsAnswerDto })
  @ApiResponse({ status: 404, description: 'NOT_FOUND, ACCOUNT_NOT_FOUND.' })
  @ApiResponse({ status: 409, description: `ACCOUNT_HAS_STARTED. ${MEANWHILE}` })
  takeBack(@CurrentUser() user: RequestUser, @Id() employeeId: string, @Param('lineId', new ParseUUIDPipe()) lineId: string, @Query(new NamedFields(VersionQuery)) { version }: Checked<VersionQuery>): Promise<BankAccountsDto> {
    return this.accounts.takeBack(user, employeeId, lineId, version);
  }
}
