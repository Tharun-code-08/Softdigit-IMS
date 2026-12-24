import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { ListEmployeesDto } from './dto/list-employees.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import { CreateDepartmentDto } from './dto/create-department.dto';
import { EmployeesService } from './employees.service';
import { RevealNumberDto } from './dto/reveal-number.dto';
import { HrPages, RequireHrCode } from '../../common/auth/hr-door.guard';
import { RequireStepUp } from '../../common/auth/step-up';
import { RequiresModule } from '../../common/config/requires-module.decorator';

@ApiTags('employees')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@Controller('employees')
export class EmployeesController {
  constructor(private readonly employees: EmployeesService) {}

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
  @ApiOperation({ summary: "The organisation's departments" })
  listDepartments(@CurrentUser() user: RequestUser) {
    return this.employees.listDepartments(user);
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
    return this.employees.createDepartment(user, dto);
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
