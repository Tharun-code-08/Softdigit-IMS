import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { HrPages, RequireHrCode } from '../../../common/auth/hr-door.guard';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { OneNameInUsage } from '../../../common/decorators/one-name-in-usage.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { XLSX_TYPE } from '../../../common/spreadsheets/list-file';
import type { RequestUser } from '../../../common/types/request-user';
import { NamedFields, type Checked } from '../../hr-setup/refusals';
import { HoldPaymentDto, MakePaymentFileDto, RecordPaymentsDto, ReleasePaymentDto, RunPaymentsAnswerDto, type RunPaymentsDto, UndoPaymentDto } from './run-payments.dto';
import { RunPaymentsService } from './run-payments.service';

const FIELD = 'details.field names the field that is wrong.';
const OK = '{ ok: true }';
const MOVED = 'RUN_STATUS_CHANGED: the run is not approved any more. PAYMENTS_CHANGED: somebody else has changed one of these payments.';
const IN_FILE = 'IN_A_FILE: somebody stands in a bank file, and nobody has said that the bank did not pay from it: details.files, details.people.';
const SHOWN = 'RUN_TOTAL_CHANGED: another total than was shown.';

/**
 * Who was paid from an approved run of the new payroll, and the bank files for it. Nothing here moves money. Without PayrollSwitchGuard:
 * while the new payroll is switched off the people of an approved run have to be paid all the same.
 */
@ApiTags('payroll')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
// Its own name would tell of payments of a run that stands in no list.
@OneNameInUsage('PayrollController')
@ApiResponse({ status: 403, description: 'OWN_RECORD: the own salary, which only the Owner changes. OWNER_ONLY: the person stands in a file of the Owner. HR_CODE_REQUIRED. Or the right is missing.' })
@ApiResponse({ status: 404, description: 'No such run or payment that the reader may know of.' })
@Controller('payroll')
export class RunPaymentsController {
  constructor(private readonly payments: RunPaymentsService) {}

  @RequirePermission('payroll:read')
  @Header('Cache-Control', 'no-store')
  @Get('runs/:id/payments')
  @ApiOperation({ summary: 'Who is paid from a run of the new payroll and who is still to be paid, with its bank files' })
  @ApiResponse({ status: 200, type: RunPaymentsAnswerDto })
  @ApiResponse({ status: 409, description: 'RUN_IS_SIMPLE: a run of the payroll of before.' })
  list(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<RunPaymentsDto> {
    return this.payments.of(user, id);
  }

  @RequirePermission('payroll:manage')
  @RequireHrCode()
  @Post('runs/:id/payments')
  @HttpCode(200)
  @ApiOperation({ summary: 'Record how people were paid, and give out their payslips with it. The run is paid once nobody is left' })
  @ApiBody({ type: RecordPaymentsDto })
  @ApiResponse({ status: 200, description: '{ ok: true, released: 2 }. released: how many payslips were given out with it. Those that were given out before stay as they are.' })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 409, description: `RUN_IS_SIMPLE. ${MOVED} ${IN_FILE} ${SHOWN} PAY_ACCOUNT_MISSING: somebody has no account or UPI ID here.` })
  record(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(RecordPaymentsDto)) dto: Checked<RecordPaymentsDto>): Promise<{ ok: true; released: number }> {
    return this.payments.record(user, id, dto);
  }

  @RequirePermission('payroll:manage', 'employee:private')
  @RequireHrCode()
  @Post('runs/:id/payment-file')
  @HttpCode(200)
  @ApiOperation({ summary: 'Make a bank file for these people. Nobody is recorded as paid by it, and it is not kept' })
  @ApiBody({ type: MakePaymentFileDto })
  @ApiResponse({ status: 200, description: 'The file.', content: { [XLSX_TYPE]: {}, 'text/csv': {} } })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({
    status: 409,
    description: `RUN_IS_SIMPLE. ${MOVED} ${IN_FILE} ${SHOWN} FILES_CHANGED: another file has this number. ACCOUNT_CHANGED: another account counts today. FILE_NOT_READY: details.people says of each why not.`,
  })
  @ApiResponse({ status: 503, description: 'The numbers cannot be opened: encryption is not set up on the server.' })
  async file(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(MakePaymentFileDto)) dto: Checked<MakePaymentFileDto>, @Res() response: Response): Promise<void> {
    const { name, type, content } = await this.payments.makeFile(user, id, dto);
    response.set({ 'Content-Type': type, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
    response.send(content);
  }

  @RequirePermission('payroll:manage')
  @Post('payments/:id/hold')
  @HttpCode(200)
  @ApiOperation({ summary: 'Hold the salary of somebody: the money waits until it is released' })
  @ApiBody({ type: HoldPaymentDto })
  @ApiResponse({ status: 200, description: OK })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 409, description: `${MOVED} ${IN_FILE}` })
  hold(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(HoldPaymentDto)) dto: Checked<HoldPaymentDto>): Promise<{ ok: true }> {
    return this.payments.hold(user, id, dto);
  }

  @RequirePermission('payroll:manage')
  @Post('payments/:id/release')
  @HttpCode(200)
  @ApiOperation({ summary: 'Release a salary that is held: the person is to be paid again' })
  @ApiBody({ type: ReleasePaymentDto })
  @ApiResponse({ status: 200, description: OK })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 409, description: MOVED })
  release(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(ReleasePaymentDto)) dto: Checked<ReleasePaymentDto>): Promise<{ ok: true }> {
    return this.payments.release(user, id, dto);
  }

  @RequirePermission('payroll:manage')
  @RequireHrCode()
  @Post('payments/:id/undo')
  @HttpCode(200)
  @ApiOperation({ summary: 'Say that a payment came back, or was recorded by mistake. The person is to be paid again, and a paid run is open again' })
  @ApiBody({ type: UndoPaymentDto })
  @ApiResponse({ status: 200, description: OK })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 409, description: MOVED })
  undo(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(UndoPaymentDto)) dto: Checked<UndoPaymentDto>): Promise<{ ok: true }> {
    return this.payments.undo(user, id, dto);
  }
}
