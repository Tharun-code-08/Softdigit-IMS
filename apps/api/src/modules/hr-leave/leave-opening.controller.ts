import { Body, Controller, Get, HttpCode, Param, Post, Put, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiExtraModels, ApiOperation, ApiResponse, ApiTags, getSchemaPath } from '@nestjs/swagger';
import type { Response } from 'express';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { XLSX_TYPE } from '../../common/spreadsheets/list-file';
import { LIST_FILE, ListUpload, WRONG_LIST } from '../../common/spreadsheets/list-upload';
import type { RequestUser } from '../../common/types/request-user';
import { SaveImportDto } from '../employee-import/employee-import.dto';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { HrLeaveGuard } from './hr-leave.guard';
import { PersonLeaveAnswerDto, type PersonLeaveDto } from './leave-balances.dto';
import { IdPipe } from './leave-fields';
import { CheckedOpeningAnswerDto, SavedOpeningAnswerDto, SetOpeningDto, type CheckedOpeningDto, type SavedOpeningDto } from './leave-opening.dto';
import { LeaveOpeningService } from './leave-opening.service';

@ApiTags('hr-leave')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrLeaveGuard)
@RequirePermission('employee:write')
@ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON. PEOPLE_READ_ONLY: only the Owner and HR see and change leave. LEAVE_OFF: leave has no first day yet. Or the right is missing.' })
@Controller('hr-leave/opening')
export class LeaveOpeningController {
  constructor(private readonly opening: LeaveOpeningService) {}

  @Get('template')
  @ApiOperation({ summary: 'The Excel file to fill in: who works here on the first day of leave, with the numbers that are here already' })
  @ApiResponse({ status: 200, description: 'The file.', content: { [XLSX_TYPE]: {} } })
  async template(@CurrentUser() user: RequestUser, @Res() response: Response): Promise<void> {
    const { day, file } = await this.opening.template(user);
    response.set({ 'Content-Type': XLSX_TYPE, 'Content-Disposition': `attachment; filename="opening-balances-${day}.xlsx"`, 'Cache-Control': 'no-store' });
    response.send(file);
  }

  @Post('check')
  @HttpCode(200)
  @UseInterceptors(ListUpload)
  @ApiOperation({ summary: 'Every problem of every row. Nothing is saved, and the file is not kept' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: LIST_FILE })
  @ApiResponse({ status: 200, type: CheckedOpeningAnswerDto })
  @ApiResponse({ status: 400, description: WRONG_LIST })
  check(@CurrentUser() user: RequestUser, @UploadedFile() file: Express.Multer.File | undefined): Promise<CheckedOpeningDto> {
    return this.opening.check(user, file);
  }

  @Post('save')
  @HttpCode(200)
  @UseInterceptors(ListUpload)
  @ApiOperation({ summary: 'Saves the numbers of everybody in the file, or of nobody. Numbers that are here already are corrected. The same key again gives the same answer' })
  @ApiConsumes('multipart/form-data')
  @ApiExtraModels(SaveImportDto)
  @ApiBody({ schema: { allOf: [{ $ref: getSchemaPath(SaveImportDto) }, LIST_FILE] } })
  @ApiResponse({ status: 200, type: SavedOpeningAnswerDto })
  @ApiResponse({ status: 400, description: WRONG_LIST })
  @ApiResponse({ status: 409, description: 'HAS_ERRORS. CHECK_AGAIN: something changed here since the check; details.checked is the new result. KEY_USED: the key belongs to another file. MONTH_LOCKED, MONTH_PAID: a month since the first day of leave is closed, and keeps what people had left.' })
  save(@CurrentUser() user: RequestUser, @UploadedFile() file: Express.Multer.File | undefined, @Body(new NamedFields(SaveImportDto)) dto: Checked<SaveImportDto>): Promise<SavedOpeningDto> {
    return this.opening.save(user, file, dto);
  }

  @Put(':employeeId')
  @ApiOperation({ summary: 'The opening balance of one person, typed in' })
  @ApiBody({ type: SetOpeningDto })
  @ApiResponse({ status: 200, type: PersonLeaveAnswerDto })
  @ApiResponse({ status: 400, description: 'details.typeId and details.field name what is wrong. TYPE_NOT_POSSIBLE: the type is not for this person.' })
  @ApiResponse({ status: 403, description: 'OWN_RECORD: only the Owner changes their own.' })
  @ApiResponse({ status: 404, description: 'NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'With details.typeId: BELOW_ZERO, details.least is the smallest number; CHANGED_MEANWHILE, details.by and details.at. NOT_HERE_THEN: not on the first day of leave. MONTH_LOCKED, MONTH_PAID: a month since the first day of leave is closed, and keeps what people had left.' })
  set(@CurrentUser() user: RequestUser, @Param('employeeId', new IdPipe()) employeeId: string, @Body(new NamedFields(SetOpeningDto)) dto: Checked<SetOpeningDto>): Promise<PersonLeaveDto> {
    return this.opening.set(user, employeeId, dto);
  }
}
