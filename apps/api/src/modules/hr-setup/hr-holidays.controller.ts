import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HrAttendanceGuard } from './hr-attendance.guard';
import { HolidayRemovedAnswerDto, HrHolidayAnswerDto, HrHolidayYearAnswerDto, ListHrHolidaysDto, RemoveHrHolidayDto, SaveHrHolidayDto, type HrHolidayDto, type HrHolidayYearDto } from './hr-holidays.dto';
import { HrHolidaysService } from './hr-holidays.service';
import { NamedFields, type Checked } from './refusals';

@ApiTags('hr-holidays')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrAttendanceGuard)
@ApiResponse({ status: 403, description: 'Attendance is not switched on for the company, or the right is missing. PEOPLE_READ_ONLY: with an HR role in the company only the Owner and HR change something.' })
@Controller('hr-holidays')
export class HrHolidaysController {
  constructor(private readonly holidays: HrHolidaysService) {}

  @RequirePermission('employee:read')
  @Get()
  @ApiOperation({ summary: 'The holidays of a year, and how many each shop has' })
  @ApiResponse({ status: 200, type: HrHolidayYearAnswerDto })
  @ApiResponse({ status: 400, description: 'The year is not last year, this year or next year.' })
  year(@CurrentUser() user: RequestUser, @Query() query: ListHrHolidaysDto): Promise<HrHolidayYearDto> {
    return this.holidays.year(user, query.year);
  }

  @RequirePermission('employee:write')
  @Post()
  @ApiOperation({ summary: 'Add a holiday for all shops or for some; a past day needs a reason' })
  @ApiBody({ type: SaveHrHolidayDto })
  @ApiResponse({ status: 201, type: HrHolidayAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  @ApiResponse({ status: 409, description: 'One of the shops has a holiday on this day.' })
  add(@CurrentUser() user: RequestUser, @Body(new NamedFields(SaveHrHolidayDto)) dto: Checked<SaveHrHolidayDto>): Promise<HrHolidayDto> {
    return this.holidays.add(user, dto);
  }

  @RequirePermission('employee:write')
  @Patch(':id')
  @ApiOperation({ summary: 'Change a holiday; a reason is needed when the old or the new day is past' })
  @ApiBody({ type: SaveHrHolidayDto })
  @ApiResponse({ status: 200, type: HrHolidayAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  @ApiResponse({ status: 404, description: 'No holiday of the company.' })
  @ApiResponse({ status: 409, description: 'One of the shops has a holiday on this day.' })
  update(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(SaveHrHolidayDto)) dto: Checked<SaveHrHolidayDto>): Promise<HrHolidayDto> {
    return this.holidays.update(user, id, dto);
  }

  /** Not DELETE: the reason must not stand in the address. */
  @RequirePermission('employee:write')
  @Post(':id/remove')
  @HttpCode(200)
  @ApiOperation({ summary: 'Remove a holiday; a past day needs a reason' })
  @ApiBody({ type: RemoveHrHolidayDto })
  @ApiResponse({ status: 200, type: HolidayRemovedAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  @ApiResponse({ status: 404, description: 'No holiday of the company.' })
  remove(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(RemoveHrHolidayDto)) dto: Checked<RemoveHrHolidayDto>): Promise<{ ok: true }> {
    return this.holidays.remove(user, id, dto.reason);
  }
}
