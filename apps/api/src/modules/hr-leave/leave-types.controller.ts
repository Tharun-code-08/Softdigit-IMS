import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { HrLeaveGuard } from './hr-leave.guard';
import { IdPipe } from './leave-fields';
import { ChangeLeaveTypeDto, LeaveTypeAnswerDto, LeaveTypesAnswerDto, NewLeaveTypeDto, SetRulesDto, TakeBackRulesDto, type LeaveTypeDto } from './leave-types.dto';
import { LeaveTypesService } from './leave-types.service';

const WRONG_RULES = 'details.field names the field that is wrong. BELOW_LAW, RULES_DO_NOT_FIT. CREDIT_WITH_THE_YEAR: the days would be given in another way from inside a leave year on.';
const NOT_FOUND = 'TYPE_NOT_FOUND';
const MEANWHILE = 'CHANGED_MEANWHILE: details.by and details.at say who changed it and when.';

@ApiTags('hr-leave')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrLeaveGuard)
@RequirePermission('employee:write')
@ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON. PEOPLE_READ_ONLY: with an HR role only the Owner and HR see and change leave. Or the right is missing.' })
@Controller('hr-leave/types')
export class LeaveTypesController {
  constructor(private readonly types: LeaveTypesService) {}

  @Get()
  @ApiOperation({ summary: 'The leave types with all their rules; a company without any gets the four to start with' })
  @ApiResponse({ status: 200, type: LeaveTypesAnswerDto })
  list(@CurrentUser() user: RequestUser): Promise<LeaveTypeDto[]> {
    return this.types.list(user);
  }

  @Post()
  @ApiOperation({ summary: 'Add a leave type. The same key again gives the same answer' })
  @ApiBody({ type: NewLeaveTypeDto })
  @ApiResponse({ status: 201, type: LeaveTypeAnswerDto })
  @ApiResponse({ status: 400, description: WRONG_RULES })
  @ApiResponse({ status: 409, description: 'NAME_TAKEN and KIND_IN_USE, with details.field. KEY_USED: the key came with something else before.' })
  add(@CurrentUser() user: RequestUser, @Body(new NamedFields(NewLeaveTypeDto)) dto: Checked<NewLeaveTypeDto>): Promise<LeaveTypeDto> {
    return this.types.add(user, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Rename a leave type, put it in the archive or take it out. Taken out, it counts from today on' })
  @ApiBody({ type: ChangeLeaveTypeDto })
  @ApiResponse({ status: 200, type: LeaveTypeAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  @ApiResponse({ status: 404, description: NOT_FOUND })
  @ApiResponse({ status: 409, description: `NAME_TAKEN and KIND_IN_USE, with details.field. TYPE_STAYS: the law gives this leave to everybody. ${MEANWHILE}` })
  update(@CurrentUser() user: RequestUser, @Param('id', new IdPipe()) id: string, @Body(new NamedFields(ChangeLeaveTypeDto)) dto: Checked<ChangeLeaveTypeDto>): Promise<LeaveTypeDto> {
    return this.types.update(user, id, dto);
  }

  @Post(':id/versions')
  @ApiOperation({ summary: 'Change the rules from a day on; a second change for the same day replaces the first. Days that were given stay' })
  @ApiBody({ type: SetRulesDto })
  @ApiResponse({ status: 201, type: LeaveTypeAnswerDto })
  @ApiResponse({ status: 400, description: WRONG_RULES })
  @ApiResponse({ status: 404, description: NOT_FOUND })
  @ApiResponse({ status: 409, description: `TYPE_ARCHIVED. ${MEANWHILE}` })
  setRules(@CurrentUser() user: RequestUser, @Param('id', new IdPipe()) id: string, @Body(new NamedFields(SetRulesDto)) dto: Checked<SetRulesDto>): Promise<LeaveTypeDto> {
    return this.types.setRules(user, id, dto);
  }

  @Delete(':id/versions/:versionId')
  @ApiOperation({ summary: 'Take back rules that have not started' })
  @ApiResponse({ status: 200, type: LeaveTypeAnswerDto })
  @ApiResponse({ status: 400, description: 'CREDIT_WITH_THE_YEAR: without these rules the later ones would start inside a leave year.' })
  @ApiResponse({ status: 404, description: 'TYPE_NOT_FOUND, RULES_NOT_FOUND' })
  @ApiResponse({ status: 409, description: `RULES_HAVE_STARTED, ONLY_RULES, TYPE_ARCHIVED. ${MEANWHILE}` })
  takeBack(
    @CurrentUser() user: RequestUser, @Param('id', new IdPipe()) id: string, @Param('versionId', new IdPipe()) versionId: string,
    @Query(new NamedFields(TakeBackRulesDto)) { version }: Checked<TakeBackRulesDto>,
  ): Promise<LeaveTypeDto> {
    return this.types.takeBack(user, id, versionId, version);
  }
}
