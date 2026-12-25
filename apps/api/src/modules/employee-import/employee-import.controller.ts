import { Body, Controller, Get, HttpCode, Post, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiExtraModels, ApiOperation, ApiResponse, ApiTags, getSchemaPath } from '@nestjs/swagger';
import type { Response } from 'express';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { oneFileUpload } from '../../common/upload/one-file-upload';
import { HrPeopleGuard } from '../hr-setup/hr-people.guard';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { CheckedImportAnswerDto, SavedImportAnswerDto, SaveImportDto, type CheckedImportDto, type SavedImportDto } from './employee-import.dto';
import { EmployeeImportService } from './employee-import.service';
import { MAX_IMPORT_BYTES } from './import-columns';
import { fileTooLarge } from './import-refusals';
import { XLSX_TYPE } from './import-template';

const WRONG_FILE = 'BAD_FILE, NO_PEOPLE, TOO_MANY_PEOPLE: the file as a whole, with details.field "file". What is wrong in a row stands in the answer of the check.';
const FILE = { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary', description: 'An .xlsx of at most 2 MB and 500 people' } } };
const Upload = oneFileUpload('file', MAX_IMPORT_BYTES, fileTooLarge);

@ApiTags('employee-import')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrPeopleGuard)
@RequirePermission('employee:write')
@ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON, or this person may not add employees.' })
@Controller('employee-import')
export class EmployeeImportController {
  constructor(private readonly imports: EmployeeImportService) {}

  @Get('template')
  @ApiOperation({ summary: 'The Excel file to fill in, with the shops and departments of the company' })
  @ApiResponse({ status: 200, description: 'The file.', content: { [XLSX_TYPE]: {} } })
  async template(@CurrentUser() user: RequestUser, @Res() response: Response): Promise<void> {
    const file = await this.imports.template(user);
    response.set({ 'Content-Type': XLSX_TYPE, 'Content-Disposition': 'attachment; filename="new-employees.xlsx"', 'Cache-Control': 'no-store' });
    response.send(file);
  }

  @Post('check')
  @HttpCode(200)
  @UseInterceptors(Upload)
  @ApiOperation({ summary: 'Every problem of every row. Nothing is saved, and the file is not kept' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: FILE })
  @ApiResponse({ status: 200, type: CheckedImportAnswerDto })
  @ApiResponse({ status: 400, description: WRONG_FILE })
  check(@CurrentUser() user: RequestUser, @UploadedFile() file: Express.Multer.File | undefined): Promise<CheckedImportDto> {
    return this.imports.check(user, file);
  }

  @Post('save')
  @HttpCode(200)
  @UseInterceptors(Upload)
  @ApiOperation({ summary: 'Adds everybody in the file, or nobody. The same key again gives the same answer' })
  @ApiConsumes('multipart/form-data')
  @ApiExtraModels(SaveImportDto)
  @ApiBody({ schema: { allOf: [{ $ref: getSchemaPath(SaveImportDto) }, FILE] } })
  @ApiResponse({ status: 200, type: SavedImportAnswerDto })
  @ApiResponse({ status: 400, description: WRONG_FILE })
  @ApiResponse({ status: 409, description: 'HAS_ERRORS. CHECK_AGAIN: something changed here since the check; details.checked is the new result. KEY_USED: the key belongs to another file.' })
  save(@CurrentUser() user: RequestUser, @UploadedFile() file: Express.Multer.File | undefined, @Body(new NamedFields(SaveImportDto)) dto: Checked<SaveImportDto>): Promise<SavedImportDto> {
    return this.imports.save(user, file, dto);
  }
}
