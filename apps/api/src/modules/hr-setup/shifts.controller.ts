import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HrAttendanceGuard } from './hr-attendance.guard';
import { NamedFields, type Checked } from './refusals';
import { ChangeShiftDto, NewShiftDto, NewShiftVersionDto, ShiftAnswerDto, ShiftsAnswerDto, type ShiftDto } from './shifts.dto';
import { ShiftsService } from './shifts.service';

@ApiTags('shifts')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrAttendanceGuard)
@ApiResponse({ status: 403, description: 'Attendance is not switched on for the company, or the right is missing. PEOPLE_READ_ONLY: with an HR role in the company only the Owner and HR change something.' })
@Controller('shifts')
export class ShiftsController {
  constructor(private readonly shifts: ShiftsService) {}

  @RequirePermission('employee:read')
  @Get()
  @ApiOperation({ summary: 'The shifts by name with all their times, archived ones last' })
  @ApiResponse({ status: 200, type: ShiftsAnswerDto })
  list(@CurrentUser() user: RequestUser): Promise<ShiftDto[]> {
    return this.shifts.list(user);
  }

  @RequirePermission('employee:write')
  @Post()
  @ApiOperation({ summary: 'Add a shift; its first times hold from any day' })
  @ApiBody({ type: NewShiftDto })
  @ApiResponse({ status: 201, type: ShiftAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  @ApiResponse({ status: 409, description: 'Another shift in use has the name.' })
  add(@CurrentUser() user: RequestUser, @Body(new NamedFields(NewShiftDto)) dto: Checked<NewShiftDto>): Promise<ShiftDto> {
    return this.shifts.add(user, dto);
  }

  @RequirePermission('employee:write')
  @Patch(':id')
  @ApiOperation({ summary: 'Rename a shift, put it in the archive or take it out' })
  @ApiBody({ type: ChangeShiftDto })
  @ApiResponse({ status: 200, type: ShiftAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  @ApiResponse({ status: 404, description: 'No shift of the company.' })
  @ApiResponse({ status: 409, description: 'Another shift in use has the name, or somebody has the shift today or later; the message says how many people.' })
  update(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(ChangeShiftDto)) dto: Checked<ChangeShiftDto>): Promise<ShiftDto> {
    return this.shifts.update(user, id, dto);
  }

  @RequirePermission('employee:write')
  @Post(':id/versions')
  @ApiOperation({ summary: 'Change the times from a day on; days before keep the old times' })
  @ApiBody({ type: NewShiftVersionDto })
  @ApiResponse({ status: 201, type: ShiftAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  @ApiResponse({ status: 404, description: 'No shift of the company.' })
  @ApiResponse({ status: 409, description: 'The shift is in the archive.' })
  addVersion(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(NewShiftVersionDto)) dto: Checked<NewShiftVersionDto>): Promise<ShiftDto> {
    return this.shifts.addVersion(user, id, dto);
  }

  @RequirePermission('employee:write')
  @Delete(':id/versions/:versionId')
  @ApiOperation({ summary: 'Take back a change of times that has not started' })
  @ApiResponse({ status: 200, type: ShiftAnswerDto })
  @ApiResponse({ status: 404, description: 'No such shift of the company, or no such change.' })
  @ApiResponse({ status: 409, description: 'These times have started.' })
  takeBack(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Param('versionId', new ParseUUIDPipe()) versionId: string): Promise<ShiftDto> {
    return this.shifts.takeBack(user, id, versionId);
  }
}
