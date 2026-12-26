import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiProduces, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { HrPages } from '../../../common/auth/hr-door.guard';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { NamedFields, type Checked } from '../../hr-setup/refusals';
import { PayrollSwitchGuard } from '../setup/payroll-switch.guard';
import { EmailPayslipDto, EmployeePayslipsAnswerDto, PayslipPdfQuery, ReleasedAnswerDto, ReleasePayslipsDto, type EmployeePayslipsDto, type ReleasedDto } from './payslips.dto';
import { type PayslipDownload, PayslipsService } from './payslips.service';

const Id = () => Param('id', new ParseUUIDPipe());

function send(res: Response, type: string, { name, content }: PayslipDownload): void {
  res.set({ 'Content-Type': type, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
  res.send(content);
}

/** A payslip has the whole PF and ESI number, so the files also need the right to private data. */
@ApiTags('payroll')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(PayrollSwitchGuard)
@ApiResponse({ status: 403, description: 'PAYROLL_OFF: not switched on for the company. PAY_HIDDEN: only the Owner sees this pay. Or the right is missing.' })
@Controller('payroll')
export class PayslipsController {
  constructor(private readonly payslips: PayslipsService) {}

  @RequirePermission('payroll:manage')
  @Post('runs/:id/release')
  @HttpCode(200)
  @ApiOperation({ summary: 'Give the payslips of an approved run out, for all people or for some. They show in the HR app once their PDF is made' })
  @ApiBody({ type: ReleasePayslipsDto })
  @ApiResponse({ status: 200, type: ReleasedAnswerDto })
  @ApiResponse({ status: 404, description: 'No such run, or one of the people has no payslip in it.' })
  @ApiResponse({ status: 409, description: 'RUN_IS_SIMPLE. RUN_NOT_APPROVED. RUN_NOT_READY: the run has to be reviewed again first.' })
  release(@CurrentUser() user: RequestUser, @Id() id: string, @Body(new NamedFields(ReleasePayslipsDto)) { employeeIds }: Checked<ReleasePayslipsDto>): Promise<ReleasedDto> {
    return this.payslips.release(user, id, employeeIds);
  }

  @RequirePermission('payroll:read', 'employee:private')
  @Get('runs/:id/payslips/zip')
  @ApiOperation({ summary: 'All released payslips of a run as one ZIP file, without those whose PDF does not come. Each one is written down' })
  @ApiProduces('application/zip')
  @ApiResponse({ status: 200, description: 'The file' })
  @ApiResponse({ status: 409, description: 'NOT_RELEASED. PDF_NOT_READY: at least one is still being made, or there is none.' })
  async all(@CurrentUser() user: RequestUser, @Id() id: string, @Res() res: Response): Promise<void> {
    send(res, 'application/zip', await this.payslips.all(user, id));
  }

  @RequirePermission('payroll:read')
  @Get('employees/:id/payslips')
  @ApiOperation({ summary: 'The payslips that an employee was given, each with its versions' })
  @ApiResponse({ status: 200, type: EmployeePayslipsAnswerDto })
  ofEmployee(@CurrentUser() user: RequestUser, @Id() id: string): Promise<EmployeePayslipsDto> {
    return this.payslips.ofEmployee(user, id);
  }

  @RequirePermission('payroll:read', 'employee:private')
  @Get('payslips/:id/pdf')
  @ApiOperation({ summary: 'The PDF of a released payslip. Each time is written down' })
  @ApiQuery({ type: PayslipPdfQuery })
  @ApiProduces('application/pdf')
  @ApiResponse({ status: 200, description: 'The file' })
  @ApiResponse({ status: 404, description: 'PAYSLIP_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'NOT_RELEASED, PDF_NOT_READY' })
  async pdf(@CurrentUser() user: RequestUser, @Id() id: string, @Query(new NamedFields(PayslipPdfQuery)) query: Checked<PayslipPdfQuery>, @Res() res: Response): Promise<void> {
    send(res, 'application/pdf', await this.payslips.pdf(user, id, query));
  }

  @RequirePermission('payroll:manage', 'employee:private')
  @Post('payslips/:id/email')
  @HttpCode(200)
  @ApiOperation({ summary: 'Send a released payslip to the email address of the record. The text of the email has no amount' })
  @ApiBody({ type: EmailPayslipDto })
  @ApiResponse({ status: 200, description: '{ ok: true }' })
  @ApiResponse({ status: 409, description: 'NO_EMAIL. EMAIL_CHANGED: the record has another address than the page showed. NOT_RELEASED, PDF_NOT_READY' })
  @ApiResponse({ status: 503, description: 'EMAIL_NOT_SENT' })
  email(@CurrentUser() user: RequestUser, @Id() id: string, @Body(new NamedFields(EmailPayslipDto)) dto: Checked<EmailPayslipDto>): Promise<{ ok: true }> {
    return this.payslips.email(user, id, dto);
  }
}
