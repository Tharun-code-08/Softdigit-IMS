import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { EmployeesExportedDto } from './dto/employees-exported.dto';
import { ListEmployeesDto } from './dto/list-employees.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import { CreateDepartmentDto } from './dto/create-department.dto';
import { ChangeDepartmentDto } from './dto/change-department.dto';
import { DepartmentsService } from './departments.service';
import { EmployeesService } from './employees.service';
import { RevealNumberDto } from './dto/reveal-number.dto';
import { HrPages, RequireHrCode } from '../../common/auth/hr-door.guard';
import { RequireStepUp } from '../../common/auth/step-up';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { HrPeopleGuard } from '../hr-setup/hr-people.guard';
import { NamedFields, type Checked } from '../hr-setup/refusals';

@ApiTags('employees')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@Controller('employees')
export class EmployeesController {
  constructor(
    private readonly employees: EmployeesService,
    private readonly departments: DepartmentsService,
  ) {}

  @RequirePermission('employee:read')
  @Get()
  @ApiOperation({ summary: 'List employees (paginated, company scoped)' })
  list(@CurrentUser() user: RequestUser, @Query() query: ListEmployeesDto) {
    return this.employees.list(user, query);
  }

  @RequirePermission('employee:read')
  @Get('summary')
  @ApiOperation({ summary: 'How many people work here, and how many are on notice' })
  summary(@CurrentUser() user: RequestUser) {
    return this.employees.summary(user);
  }

  @RequirePermission('employee:read')
  @Get('departments')
  @ApiOperation({ summary: "The organisation's departments, each with how many people have it today" })
  listDepartments(@CurrentUser() user: RequestUser) {
    return this.departments.list(user);
  }

  @RequirePermission('employee:read')
  @Get('shops')
  @ApiOperation({ summary: 'The active shops by name, for the staff form; HR alone may not open the shop list of the company' })
  listShops(@CurrentUser() user: RequestUser) {
    return this.employees.listShops(user);
  }

  @RequirePermission('employee:write')
  @Post('departments')
  @ApiOperation({ summary: 'Add a department' })
  createDepartment(@CurrentUser() user: RequestUser, @Body() dto: CreateDepartmentDto) {
    return this.departments.add(user, dto);
  }

  @RequirePermission('employee:write')
  @UseGuards(HrPeopleGuard)
  @Patch('departments/:id')
  @ApiOperation({ summary: 'Rename a department, change its code, put it in the archive or take it out' })
  @ApiBody({ type: ChangeDepartmentDto })
  @ApiResponse({ status: 200, description: 'The department, as in the list' })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  @ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON: not switched on for the company. PEOPLE_READ_ONLY: with an HR role in the company only the Owner and HR change this. Or the right is missing.' })
  @ApiResponse({ status: 404, description: 'No department of the company.' })
  @ApiResponse({ status: 409, description: 'NAME_TAKEN. DEPARTMENT_IN_USE: details.people have it today or later. CHANGED_MEANWHILE: details.by and details.at say who changed it and when.' })
  changeDepartment(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(ChangeDepartmentDto)) dto: Checked<ChangeDepartmentDto>) {
    return this.departments.change(user, id, dto);
  }

  @RequirePermission('employee:read')
  @UseGuards(HrPeopleGuard)
  @Post('exported')
  @HttpCode(204)
  @ApiOperation({ summary: 'Keeps in the audit log that somebody takes the list with them. The page asks before it makes the file' })
  @ApiResponse({ status: 204, description: 'It is kept.' })
  @ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON, or the right is missing.' })
  async exported(@CurrentUser() user: RequestUser, @Body() dto: EmployeesExportedDto): Promise<void> {
    await this.employees.exported(user, dto);
  }

  @RequirePermission('employee:read')
  @Get(':id')
  @ApiOperation({ summary: 'Get an employee by id' })
  get(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.employees.get(user, id);
  }

  @RequirePermission('employee:private')
  @RequireStepUp()
  @RequireHrCode()
  @Post(':id/reveal')
  @ApiOperation({ summary: 'Show one full bank or ID number; each time is logged' })
  reveal(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: RevealNumberDto) {
    return this.employees.reveal(user, id, dto.field);
  }

  @RequirePermission('employee:write', 'employee:private')
  @UseGuards(HrPeopleGuard)
  @Post(':id/aadhaar/keep-last-four')
  @HttpCode(200)
  @ApiOperation({ summary: 'Of a whole Aadhaar number that was saved as another ID, keep only the last four digits; it cannot be undone' })
  @ApiResponse({ status: 200, description: 'The employee, as from GET. Also when no whole number is saved any more.' })
  @ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON. PEOPLE_READ_ONLY. OWN_RECORD. PAY_HIDDEN: only the Owner sees the numbers of this person. Or the right is missing.' })
  @ApiResponse({ status: 404, description: 'NOT_FOUND: no employee of the company.' })
  keepLastFour(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.employees.keepLastFour(user, id);
  }

  @RequirePermission('employee:write')
  @Post()
  @ApiOperation({ summary: 'Create an employee' })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateEmployeeDto) {
    return this.employees.create(user, dto);
  }

  @RequirePermission('employee:write')
  @Patch(':id')
  @ApiOperation({ summary: 'Update an employee' })
  update(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateEmployeeDto,
  ) {
    return this.employees.update(user, id, dto);
  }
}
