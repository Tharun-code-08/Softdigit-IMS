import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiExtraModels, ApiOperation, ApiResponse, ApiTags, getSchemaPath } from '@nestjs/swagger';
import type { Response } from 'express';
import { HrPages } from '../../../common/auth/hr-door.guard';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { OneNameInUsage } from '../../../common/decorators/one-name-in-usage.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { XLSX_TYPE } from '../../../common/spreadsheets/list-file';
import { LIST_FILE, ListUpload, WRONG_LIST } from '../../../common/spreadsheets/list-upload';
import type { RequestUser } from '../../../common/types/request-user';
import { NamedFields, type Checked } from '../../hr-setup/refusals';
import { PayrollSwitchGuard } from '../setup/payroll-switch.guard';
import {
  CheckedTotalsAnswerDto, OpeningTotalsAnswerDto, OpeningTotalsQuery, PersonTotalsAnswerDto, SavedTotalsAnswerDto, SaveTotalsDto, SetTotalsDto, TotalsMonthDto,
  type CheckedTotalsDto, type OpeningTotalsDto, type PersonTotalsDto, type SavedTotalsDto,
} from './opening-totals.dto';
import { OpeningTotalsService } from './opening-totals.service';

const FIELD = 'details.field names the field that is wrong.';
const OTHER_MONTH = 'OTHER_FIRST_MONTH: the new payroll has started with another month.';

@ApiTags('payroll')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@OneNameInUsage()
@UseGuards(PayrollSwitchGuard)
@ApiResponse({ status: 403, description: 'PAYROLL_OFF: not switched on for the company. PAY_HIDDEN: only the Owner sees this pay. OWN_RECORD: for a change. Or the right is missing.' })
@ApiResponse({ status: 409, description: OTHER_MONTH })
@Controller('payroll')
export class OpeningTotalsController {
  constructor(private readonly totals: OpeningTotalsService) {}

  @RequirePermission('payroll:read')
  @Get('opening-totals')
  @ApiOperation({ summary: 'What each person was paid before the first month of the new payroll, and who has no totals yet' })
  @ApiResponse({ status: 200, type: OpeningTotalsAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  list(@CurrentUser() user: RequestUser, @Query(new NamedFields(OpeningTotalsQuery)) query: Checked<OpeningTotalsQuery>): Promise<OpeningTotalsDto> {
    return this.totals.list(user, query);
  }

  @RequirePermission('payroll:manage')
  @Get('opening-totals/template')
  @ApiOperation({ summary: 'The Excel file to fill in, with numbers and names and without any amount' })
  @ApiResponse({ status: 200, description: 'The file.', content: { [XLSX_TYPE]: {} } })
  @ApiResponse({ status: 400, description: FIELD })
  async template(@CurrentUser() user: RequestUser, @Query(new NamedFields(TotalsMonthDto)) { firstMonth }: Checked<TotalsMonthDto>, @Res() response: Response): Promise<void> {
    const { month, file } = await this.totals.template(user, firstMonth);
    response.set({ 'Content-Type': XLSX_TYPE, 'Content-Disposition': `attachment; filename="opening-totals-${month}.xlsx"`, 'Cache-Control': 'no-store' });
    response.send(file);
  }

  @RequirePermission('payroll:manage')
  @Post('opening-totals/check')
  @HttpCode(200)
  @UseInterceptors(ListUpload)
  @ApiOperation({ summary: 'Every problem of every row. Nothing is saved, and the file is not kept' })
  @ApiConsumes('multipart/form-data')
  @ApiExtraModels(TotalsMonthDto)
  @ApiBody({ schema: { allOf: [{ $ref: getSchemaPath(TotalsMonthDto) }, LIST_FILE] } })
  @ApiResponse({ status: 200, type: CheckedTotalsAnswerDto })
  @ApiResponse({ status: 400, description: `${WRONG_LIST} ${FIELD}` })
  check(@CurrentUser() user: RequestUser, @UploadedFile() file: Express.Multer.File | undefined, @Body(new NamedFields(TotalsMonthDto)) { firstMonth }: Checked<TotalsMonthDto>): Promise<CheckedTotalsDto> {
    return this.totals.check(user, file, firstMonth);
  }

  @RequirePermission('payroll:manage')
  @Post('opening-totals/save')
  @HttpCode(200)
  @UseInterceptors(ListUpload)
  @ApiOperation({ summary: 'Saves the totals of everybody in the file, or of nobody. Totals that are here already are corrected. The same key again gives the same answer' })
  @ApiConsumes('multipart/form-data')
  @ApiExtraModels(SaveTotalsDto)
  @ApiBody({ schema: { allOf: [{ $ref: getSchemaPath(SaveTotalsDto) }, LIST_FILE] } })
  @ApiResponse({ status: 200, type: SavedTotalsAnswerDto })
  @ApiResponse({ status: 400, description: `${WRONG_LIST} ${FIELD}` })
  @ApiResponse({ status: 409, description: `HAS_ERRORS. CHECK_AGAIN: something changed here since the check; details.checked is the new result. KEY_USED: the key belongs to another file. ${OTHER_MONTH}` })
  save(@CurrentUser() user: RequestUser, @UploadedFile() file: Express.Multer.File | undefined, @Body(new NamedFields(SaveTotalsDto)) dto: Checked<SaveTotalsDto>): Promise<SavedTotalsDto> {
    return this.totals.save(user, file, dto);
  }

  @RequirePermission('payroll:manage')
  @Put('employees/:id/opening-totals')
  @ApiOperation({ summary: 'The opening totals of one person, typed in' })
  @ApiBody({ type: SetTotalsDto })
  @ApiResponse({ status: 200, type: PersonTotalsAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 404, description: 'No such person in the company.' })
  @ApiResponse({ status: 409, description: `CHANGED_MEANWHILE: details.by and details.at say who changed them and when. NOT_HERE_THEN: nobody asks for the totals of this person. ${OTHER_MONTH}` })
  set(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(SetTotalsDto)) dto: Checked<SetTotalsDto>): Promise<PersonTotalsDto> {
    return this.totals.set(user, id, dto);
  }
}
