import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PayrollRunStatus } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { IsEnum, IsOptional } from 'class-validator';
import type { RequestUser } from '../../common/types/request-user';
import { PayrollService } from './payroll.service';
import { CreateSalaryComponentDto } from './dto/create-salary-component.dto';
import { UpdateSalaryComponentDto } from './dto/update-salary-component.dto';
import { CreateStructureLineDto } from './dto/create-structure-line.dto';
import { CreatePayrollRunDto } from './dto/create-payroll-run.dto';
import { PayRunDto } from './dto/pay-run.dto';
import { PayslipLineDto } from './dto/payslip-line.dto';
import { RequiresModule } from '../../common/config/requires-module.decorator';

/**
 * Payroll reads with employee:read and is built with employee:write, because a run is
 * made from the staff master. Moving a run between its money states needs the books:
 * approving takes accounting:approve and paying takes accounting:post.
 */
class ListRunsQuery {
  @IsOptional()
  @IsEnum(PayrollRunStatus)
  status?: PayrollRunStatus;
}

@ApiTags('payroll')
@ApiBearerAuth()
@RequiresModule('employees')
@Controller('payroll')
export class PayrollController {
  constructor(private readonly payroll: PayrollService) {}

  // ── Components ────────────────────────────────────────────────────────────────

  @RequirePermission('employee:read')
  @Get('components')
  @ApiOperation({ summary: "The organisation's salary component catalogue" })
  listComponents(@CurrentUser() user: RequestUser) {
    return this.payroll.listComponents(user);
  }

  @RequirePermission('employee:write')
  @Post('components')
  @ApiOperation({ summary: 'Add a salary component' })
  createComponent(@CurrentUser() user: RequestUser, @Body() dto: CreateSalaryComponentDto) {
    return this.payroll.createComponent(user, dto);
  }

  @RequirePermission('employee:write')
  @Patch('components/:id')
  @ApiOperation({ summary: 'Rename a component, flag it statutory or archive it' })
  updateComponent(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateSalaryComponentDto,
  ) {
    return this.payroll.updateComponent(user, id, dto);
  }

  // ── Employee pay structures ───────────────────────────────────────────────────

  @RequirePermission('employee:read')
  @Get('employees/:employeeId/structure')
  @ApiOperation({ summary: "An employee's current pay lines" })
  getEmployeeStructure(@CurrentUser() user: RequestUser, @Param('employeeId', new ParseUUIDPipe()) employeeId: string) {
    return this.payroll.getEmployeeStructure(user, employeeId);
  }

  @RequirePermission('employee:write')
  @Post('employees/:employeeId/structure')
  @ApiOperation({ summary: 'Put a component on an employee pay (the old value is superseded)' })
  addStructureLine(
    @CurrentUser() user: RequestUser,
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @Body() dto: CreateStructureLineDto,
  ) {
    return this.payroll.addStructureLine(user, employeeId, dto);
  }

  @RequirePermission('employee:write')
  @Delete('structure/:lineId')
  @ApiOperation({ summary: 'Take a component off an employee pay' })
  removeStructureLine(@CurrentUser() user: RequestUser, @Param('lineId', new ParseUUIDPipe()) lineId: string) {
    return this.payroll.removeStructureLine(user, lineId);
  }

  // ── Runs ──────────────────────────────────────────────────────────────────────

  @RequirePermission('employee:read')
  @Get('runs')
  @ApiOperation({ summary: 'The payroll runs, newest first' })
  listRuns(@CurrentUser() user: RequestUser, @Query() query: ListRunsQuery) {
    return this.payroll.listRuns(user, query);
  }

  @RequirePermission('employee:read')
  @Get('runs/:id')
  @ApiOperation({ summary: 'One run with its payslips and lines' })
  getRun(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.payroll.getRun(user, id);
  }

  @RequirePermission('employee:write')
  @Post('runs')
  @ApiOperation({ summary: 'Open a run for a month (one run per month)' })
  createRun(@CurrentUser() user: RequestUser, @Body() dto: CreatePayrollRunDto) {
    return this.payroll.createRun(user, dto);
  }

  @RequirePermission('employee:write')
  @Post('runs/:id/generate')
  @ApiOperation({ summary: "Build every active employee's payslip from their pay structure" })
  generate(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.payroll.generate(user, id);
  }

  @RequirePermission('employee:write')
  @Post('payslips/:id/lines')
  @ApiOperation({ summary: 'Add a manual line to a payslip while the run is editable' })
  addPayslipLine(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: PayslipLineDto,
  ) {
    return this.payroll.addPayslipLine(user, id, dto);
  }

  @RequirePermission('employee:write')
  @Delete('payslips/lines/:lineId')
  @ApiOperation({ summary: 'Remove a payslip line while the run is editable' })
  removePayslipLine(@CurrentUser() user: RequestUser, @Param('lineId', new ParseUUIDPipe()) lineId: string) {
    return this.payroll.removePayslipLine(user, lineId);
  }

  @RequirePermission('employee:write')
  @Post('runs/:id/review')
  @ApiOperation({ summary: 'Send a draft run for review; the numbers freeze here' })
  review(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.payroll.review(user, id);
  }

  @RequirePermission('accounting:approve')
  @Post('runs/:id/approve')
  @ApiOperation({ summary: 'Sign a reviewed run off; the payslips lock' })
  approve(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.payroll.approve(user, id);
  }

  @RequirePermission('accounting:post')
  @Post('runs/:id/pay')
  @ApiOperation({ summary: 'Mark an approved run paid, with the bank reference of the payout' })
  pay(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: PayRunDto) {
    return this.payroll.pay(user, id, dto);
  }
}
