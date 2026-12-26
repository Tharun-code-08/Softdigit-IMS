import { Controller, Get, Header, Param, ParseUUIDPipe, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProduces, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { AllowStaff } from '../../../common/decorators/allow-staff.decorator';
import { AuthenticatedOnly } from '../../../common/decorators/authenticated-only.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { HR_APP_LIMIT } from '../../hr-app/hr-app-limits';
import { MyPayslipsService } from './my-payslips.service';
import { payslipNotFound } from './payslip-refusals';
import { MyPayslipsAnswerDto, type MyPayslipDto } from './payslips.dto';

/** What the HR app shows a person of their own payslips. */
@ApiTags('hr-me')
@ApiBearerAuth()
@RequiresModule('employees')
@Throttle(HR_APP_LIMIT)
@AuthenticatedOnly("the caller's own payslips, by the employee their login is linked to")
@ApiResponse({ status: 400, description: 'Not called from the HR app.' })
@ApiResponse({ status: 401, description: 'PHONE_SIGNED_OUT: this phone was signed out and has no newer sign-in.' })
@ApiResponse({ status: 403, description: 'NOT_AN_EMPLOYEE, PAYROLL_OFF.' })
@Controller('hr/me/payslips')
export class MyPayslipsController {
  constructor(private readonly payslips: MyPayslipsService) {}

  @AllowStaff()
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: the 24 newest payslips of the person, without an amount' })
  @ApiResponse({ status: 200, type: MyPayslipsAnswerDto })
  list(@CurrentUser() user: RequestUser, @Req() req: Request): Promise<MyPayslipDto[]> {
    return this.payslips.list(user, req.headers);
  }

  @AllowStaff()
  @Get(':id/pdf')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: the PDF of a payslip of the person. It counts as opened then' })
  @ApiProduces('application/pdf')
  @ApiResponse({ status: 200, description: 'The file' })
  @ApiResponse({ status: 404, description: 'PAYSLIP_NOT_FOUND: not of this person, or the person was left out of the run.' })
  @ApiResponse({ status: 409, description: 'PAYSLIP_TAKEN_BACK: it is being corrected.' })
  async pdf(@CurrentUser() user: RequestUser, @Req() req: Request, @Param('id', new ParseUUIDPipe({ exceptionFactory: payslipNotFound })) id: string, @Res() res: Response): Promise<void> {
    const content = await this.payslips.pdf(user, req.headers, id);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="payslip.pdf"' });
    res.send(content);
  }
}
