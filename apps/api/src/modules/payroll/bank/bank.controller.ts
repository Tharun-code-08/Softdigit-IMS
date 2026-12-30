import { Body, type CanActivate, Controller, type ExecutionContext, ForbiddenException, Get, Header, HttpCode, Injectable, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages, RequireHrCode } from '../../../common/auth/hr-door.guard';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { FeatureFlagsService } from '../../../common/workflow-engine/ops/feature-flags.service';
import { NamedFields, type Checked } from '../../hr-setup/refusals';
import { isSwitchedOn } from '../../hr-setup/hr-attendance.guard';
import { BankAnswerByHandDto, BankSettingsAnswerDto, type BankSettingsDto, BankTestAnswerDto, ReleaseToBankDto, RunBankAnswerDto, type RunBankAnswerDataDto, SaveBankConnectionDto } from './bank.dto';
import { BankConnectionService } from './bank-connection.service';
import { BankPayService } from './bank-pay.service';

/** While paying from the bank is switched off nothing is connected or released. What was released is still followed and can be answered. */
@Injectable()
export class BankSwitchGuard implements CanActivate {
  constructor(private readonly flags: FeatureFlagsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (await isSwitchedOn(context, this.flags, 'hr-bank-pay')) return true;
    // The code of the new payroll being off: the pages hide what belongs to it.
    throw new ForbiddenException({ message: 'Paying from the bank is not switched on for your company.', code: 'PAYROLL_OFF' });
  }
}

const OK = '{ ok: true }';
const FIELD = 'details.field names the field that is wrong. Nothing was saved.';

@ApiTags('payroll')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@ApiResponse({ status: 403, description: 'OWNER_ONLY: only the Owner pays from the bank. PAYROLL_OFF: not switched on. HR_CODE_REQUIRED. Or the right is missing.' })
@Controller('payroll')
export class BankController {
  constructor(private readonly connections: BankConnectionService, private readonly pay: BankPayService) {}

  @UseGuards(BankSwitchGuard)
  @RequirePermission('payroll:manage', 'employee:private')
  @Header('Cache-Control', 'no-store')
  @Get('bank-connection')
  @ApiOperation({ summary: 'The bank from which salaries are paid, and the banks that can be connected' })
  @ApiResponse({ status: 200, type: BankSettingsAnswerDto })
  connection(@CurrentUser() user: RequestUser): Promise<BankSettingsDto> {
    return this.connections.of(user);
  }

  @UseGuards(BankSwitchGuard)
  @RequirePermission('payroll:manage', 'employee:private')
  @Put('bank-connection')
  @ApiOperation({ summary: 'Connect a bank, or change the connection. A change of the account asks for a new test' })
  @ApiBody({ type: SaveBankConnectionDto })
  @ApiResponse({ status: 200, type: BankSettingsAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 409, description: 'BANK_PAYMENTS_OPEN: payments are still with the bank of before.' })
  @ApiResponse({ status: 503, description: 'The server has no key for it.' })
  save(@CurrentUser() user: RequestUser, @Body(new NamedFields(SaveBankConnectionDto)) dto: Checked<SaveBankConnectionDto>): Promise<BankSettingsDto> {
    return this.connections.save(user, dto);
  }

  @UseGuards(BankSwitchGuard)
  @RequirePermission('payroll:manage', 'employee:private')
  @Post('bank-connection/test')
  @HttpCode(200)
  @ApiOperation({ summary: 'Ask the bank whether the connection works. Nothing is paid' })
  @ApiResponse({ status: 200, type: BankTestAnswerDto })
  @ApiResponse({ status: 409, description: 'BANK_NOT_CONNECTED.' })
  test(@CurrentUser() user: RequestUser): Promise<{ ok: boolean; message: string }> {
    return this.connections.test(user);
  }

  @RequirePermission('payroll:read')
  @Header('Cache-Control', 'no-store')
  @Get('runs/:id/bank-release')
  @ApiOperation({ summary: 'Whether the people of a run can be paid from the bank, and whose account was never paid before' })
  @ApiResponse({ status: 200, type: RunBankAnswerDto })
  about(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<RunBankAnswerDataDto> {
    return this.pay.about(user, id);
  }

  @UseGuards(BankSwitchGuard)
  @RequirePermission('payroll:manage', 'employee:private')
  @RequireHrCode()
  @Post('runs/:id/bank-release')
  @HttpCode(200)
  @ApiOperation({ summary: 'Pay these people from the bank. It is sent right after, and followed until the bank says that it paid or refused' })
  @ApiBody({ type: ReleaseToBankDto })
  @ApiResponse({ status: 200, description: '{ ok: true, sent: 3 }' })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 409, description: 'BANK_NOT_CONNECTED, PAYMENTS_CHANGED, IN_A_FILE, ACCOUNT_CHANGED, RUN_TOTAL_CHANGED, FILE_NOT_READY, FIRST_PAYMENT_TO_ACCOUNT, OVER_BANK_LIMIT.' })
  release(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(ReleaseToBankDto)) dto: Checked<ReleaseToBankDto>): Promise<{ ok: true; sent: number }> {
    return this.pay.release(user, id, dto);
  }

  @RequirePermission('payroll:manage')
  @RequireHrCode()
  @Post('payments/:id/bank-answer')
  @HttpCode(200)
  @ApiOperation({ summary: 'Say what the bank did with a payment that was released, from its own page or statement' })
  @ApiBody({ type: BankAnswerByHandDto })
  @ApiResponse({ status: 200, description: OK })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 409, description: 'PAYMENTS_CHANGED, STILL_SENDING.' })
  answer(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(BankAnswerByHandDto)) dto: Checked<BankAnswerByHandDto>): Promise<{ ok: true }> {
    return this.pay.answer(user, id, dto);
  }
}
