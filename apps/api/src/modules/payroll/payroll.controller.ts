import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProduces, ApiPropertyOptional, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { PayrollRunStatus } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { OneNameInUsage } from '../../common/decorators/one-name-in-usage.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { IsEnum, IsIn, IsOptional } from 'class-validator';
import type { RequestUser } from '../../common/types/request-user';
import { PayrollService } from './payroll.service';
import { PayrollSwitchGuard } from './setup/payroll-switch.guard';
import { CreateSalaryComponentDto } from './dto/create-salary-component.dto';
import { UpdateSalaryComponentDto } from './dto/update-salary-component.dto';
import { CreateStructureLineDto } from './dto/create-structure-line.dto';
import { CreatePayrollRunDto } from './dto/create-payroll-run.dto';
import { PayRunDto } from './dto/pay-run.dto';
import { PayslipLineDto } from './dto/payslip-line.dto';
import { ApproveRunDto } from './dto/approve-run.dto';
import { RemoveStructureLineQuery } from './dto/remove-structure-line.query';
import { ReturnRunDto } from './dto/return-run.dto';
import { ReviewRunDto } from './dto/review-run.dto';
import { HrPages, RequireHrCode } from '../../common/auth/hr-door.guard';
import { RequiresPlanFeature } from '../billing/decorators/requires-plan-feature.decorator';
import { RequiresModule } from '../../common/config/requires-module.decorator';

/**
 * Payroll has its own permissions, because a salary is more private than the rest of the staff
 * record: payroll:read to see pay and payslips, payroll:manage to change pay and to build, approve,
 * send back and pay a run. Only the Owner can give them (OWNER_GRANTED_PERMISSIONS). A run's
 * payslips change only while it is a draft; an employee's pay lines can change at any time.
 */
class ListRunsQuery {
  @IsOptional()
  @IsEnum(PayrollRunStatus)
  status?: PayrollRunStatus;

  @ApiPropertyOptional({ enum: ['ALL'], description: "Runs of every kind, each with its kind, and for the Owner also the Owner's own ones. Without it each month has at most one run" })
  @IsOptional()
  @IsIn(['ALL'])
  types?: 'ALL';
}

@ApiTags('payroll')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
// A step that is counted twice in a month would tell of a second run.
@OneNameInUsage()
@Controller('payroll')
export class PayrollController {
  constructor(private readonly payroll: PayrollService) {}

  // ── Components ────────────────────────────────────────────────────────────────

  @RequirePermission('payroll:read')
  @Get('components')
  @ApiOperation({ summary: "The organisation's salary component catalogue" })
  listComponents(@CurrentUser() user: RequestUser) {
    return this.payroll.listComponents(user);
  }

  @RequirePermission('payroll:manage')
  @Post('components')
  @ApiOperation({ summary: 'Add a salary component' })
  createComponent(@CurrentUser() user: RequestUser, @Body() dto: CreateSalaryComponentDto) {
    return this.payroll.createComponent(user, dto);
  }

  @RequirePermission('payroll:manage')
  @Patch('components/:id')
  @ApiOperation({ summary: 'Rename a component, set its kind, flag it statutory or switch it off (with the last day it is paid)' })
  updateComponent(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateSalaryComponentDto,
  ) {
    return this.payroll.updateComponent(user, id, dto);
  }

  // ── Employee pay structures ───────────────────────────────────────────────────

  @RequirePermission('payroll:read')
  @Get('employees/:employeeId/structure')
  @ApiOperation({ summary: "An employee's pay lines from today on, current and upcoming" })
  getEmployeeStructure(@CurrentUser() user: RequestUser, @Param('employeeId', new ParseUUIDPipe()) employeeId: string) {
    return this.payroll.getEmployeeStructure(user, employeeId);
  }

  @RequirePermission('payroll:manage')
  @Post('employees/:employeeId/structure')
  @ApiOperation({ summary: 'Set the amount of a component on an employee pay from a day on, or its percentage of another one. Answers { waits: true } when the Owner has to say yes first' })
  addStructureLine(
    @CurrentUser() user: RequestUser,
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @Body() dto: CreateStructureLineDto,
  ) {
    return this.payroll.addStructureLine(user, employeeId, dto);
  }

  @RequirePermission('payroll:manage')
  @Delete('structure/:lineId')
  @ApiOperation({ summary: 'Take a component off an employee pay after a last day. Not with the new payroll, which needs a reason' })
  removeStructureLine(
    @CurrentUser() user: RequestUser,
    @Param('lineId', new ParseUUIDPipe()) lineId: string,
    @Query() query: RemoveStructureLineQuery,
  ) {
    return this.payroll.removeStructureLine(user, lineId, query.lastDay);
  }

  // ── Runs ──────────────────────────────────────────────────────────────────────

  @RequirePermission('payroll:read')
  @Get('runs')
  @ApiOperation({ summary: 'The payroll runs, newest first' })
  listRuns(@CurrentUser() user: RequestUser, @Query() query: ListRunsQuery) {
    return this.payroll.listRuns(user, query);
  }

  @RequirePermission('payroll:read')
  @Get('runs/:id')
  @ApiOperation({ summary: 'One run with its payslips, lines, who is not calculated and whether it is out of date' })
  getRun(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.payroll.getRun(user, id);
  }

  @RequirePermission('payroll:read')
  // Downloading starts at Pro, as for every report; the run itself is on the page in every plan.
  @RequiresPlanFeature('report_export', { reads: true })
  @RequireHrCode()
  @Get('runs/:id/export')
  @ApiOperation({ summary: 'The salaries of a paid run as a CSV file; each time is in the HR history' })
  @ApiProduces('text/csv')
  async exportRun(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Res() res: Response) {
    const { filename, content } = await this.payroll.exportRun(user, id);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' });
    res.send(content);
  }

  @RequirePermission('payroll:manage')
  @Post('runs')
  @ApiOperation({ summary: 'Open the run of a month (one per month), a leaver run for one person, or an extra run for some people' })
  createRun(@CurrentUser() user: RequestUser, @Body() dto: CreatePayrollRunDto) {
    return this.payroll.createRun(user, dto);
  }

  @RequirePermission('payroll:manage')
  @UseGuards(PayrollSwitchGuard)
  @Delete('runs/:id')
  @ApiOperation({ summary: 'Delete the draft of a leaver or an extra run, with everything that was typed for it' })
  @ApiResponse({ status: 409, description: 'MONTHLY_STAYS: a monthly run cannot be deleted. RUN_NOT_DRAFT. RUN_HAS_FILES: a bank file was made for it' })
  deleteRun(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.payroll.deleteRun(user, id);
  }

  @RequirePermission('payroll:manage')
  @Post('runs/:id/generate')
  @ApiOperation({ summary: "Build the payslips of everyone employed in the month (draft only)" })
  generate(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.payroll.generate(user, id);
  }

  @RequirePermission('payroll:manage')
  @Post('payslips/:id/lines')
  @ApiOperation({ summary: 'Add a manual line to a payslip (draft only)' })
  addPayslipLine(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: PayslipLineDto,
  ) {
    return this.payroll.addPayslipLine(user, id, dto);
  }

  @RequirePermission('payroll:manage')
  @Delete('payslips/lines/:lineId')
  @ApiOperation({ summary: 'Remove a manual payslip line (draft only)' })
  removePayslipLine(@CurrentUser() user: RequestUser, @Param('lineId', new ParseUUIDPipe()) lineId: string) {
    return this.payroll.removePayslipLine(user, lineId);
  }

  @RequirePermission('payroll:manage')
  @Post('runs/:id/review')
  @ApiOperation({ summary: 'Send a draft run for review; the numbers freeze here. One of the new payroll with every point of its check confirmed' })
  review(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto?: ReviewRunDto) {
    return this.payroll.review(user, id, dto);
  }

  @RequirePermission('payroll:manage')
  @RequireHrCode()
  @Post('runs/:id/approve')
  @ApiOperation({ summary: 'Sign a reviewed run off, naming the net total and the review that were shown' })
  @ApiResponse({ status: 409, description: 'RUN_STATUS_CHANGED. RUN_TOTAL_CHANGED: another total or another review than the page showed. CHANGED_SINCE_REVIEW: the run is out of date, and the request does not say that the approver knows it. BOOKS_SHOW_PAY: as with knowsBooks. LAST_DAY_CHANGED, LEAVE_CHANGED: of a leaver run, which has to go back to draft.' })
  approve(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ApproveRunDto) {
    return this.payroll.approve(user, id, dto);
  }

  // The service decides by status: with an HR role, only the Owner sends back a run that is approved.
  @RequirePermission('payroll:manage')
  @Post('runs/:id/return')
  @ApiOperation({ summary: 'Send a run in review, or an approved unpaid one, back to draft with a reason' })
  returnToDraft(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ReturnRunDto) {
    return this.payroll.returnToDraft(user, id, dto);
  }

  @RequirePermission('payroll:manage')
  @RequireHrCode()
  @Post('runs/:id/pay')
  @ApiOperation({ summary: 'Mark an approved run paid, naming the net total that was shown, the bank reference and the date of the payout' })
  pay(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: PayRunDto) {
    return this.payroll.pay(user, id, dto);
  }
}
