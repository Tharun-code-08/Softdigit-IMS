import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiExtraModels, ApiOperation, ApiResponse, ApiTags, getSchemaPath } from '@nestjs/swagger';
import type { Response } from 'express';
import { HrPages, RequireHrCode } from '../../common/auth/hr-door.guard';
import { RequireStepUp } from '../../common/auth/step-up';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { oneFileUpload } from '../../common/upload/one-file-upload';
import { HrPeopleGuard } from '../hr-setup/hr-people.guard';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { fileTooLarge, MAX_DOCUMENT_BYTES } from './document-file';
import { AddDocumentDto, ChangeDocumentDto, DeleteDocumentDto, DocumentAnswerDto, DocumentsAnswerDto, type DocumentDto } from './documents.dto';
import { HrDocumentsService } from './hr-documents.service';

const FIELD = 'details.field names the field that is wrong. Nothing was saved.';
const Employee = () => Param('employeeId', new ParseUUIDPipe());
const Document = () => Param('documentId', new ParseUUIDPipe());

@ApiTags('employee-documents')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrPeopleGuard)
@ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON, or the right is missing. PAY_HIDDEN: only the Owner sees the documents of this person. OWN_RECORD: only the Owner changes those of the person who is signed in.' })
@ApiResponse({ status: 404, description: 'NOT_FOUND: no such employee in the company, or the document is not there any more.' })
@Controller('employees/:employeeId/documents')
export class HrDocumentsController {
  constructor(private readonly documents: HrDocumentsService) {}

  @RequirePermission('employee:private')
  @Get()
  @ApiOperation({ summary: 'The documents of an employee, also which ones were deleted' })
  @ApiResponse({ status: 200, type: DocumentsAnswerDto })
  list(@CurrentUser() user: RequestUser, @Employee() employeeId: string): Promise<DocumentDto[]> {
    return this.documents.list(user, employeeId);
  }

  @RequirePermission('employee:private', 'employee:write')
  @Post()
  @HttpCode(200)
  @UseInterceptors(oneFileUpload('file', MAX_DOCUMENT_BYTES, fileTooLarge))
  @ApiOperation({ summary: 'Add a document: one PDF, JPEG or PNG of at most 5 MB. A picture is drawn again without what the camera wrote beside it' })
  @ApiConsumes('multipart/form-data')
  @ApiExtraModels(AddDocumentDto)
  @ApiBody({ schema: { allOf: [{ $ref: getSchemaPath(AddDocumentDto) }, { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary' } } }] } })
  @ApiResponse({ status: 200, type: DocumentAnswerDto })
  @ApiResponse({ status: 400, description: `BAD_DOCUMENT, COVER_AADHAAR, TOO_MANY_DOCUMENTS, FILE_BLOCKED. ${FIELD}` })
  @ApiResponse({ status: 429, description: 'TENANT_QUOTA_EXCEEDED: the storage of the company is full.' })
  @ApiResponse({ status: 503, description: 'DOCUMENT_NOT_STORED: try again with the same key.' })
  add(
    @CurrentUser() user: RequestUser,
    @Employee() employeeId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body(new NamedFields(AddDocumentDto)) dto: Checked<AddDocumentDto>,
  ): Promise<DocumentDto> {
    return this.documents.add(user, employeeId, file?.buffer, dto);
  }

  @RequirePermission('employee:private', 'employee:write')
  @Patch(':documentId')
  @ApiOperation({ summary: 'Change the title or the end date of a document' })
  @ApiBody({ type: ChangeDocumentDto })
  @ApiResponse({ status: 200, type: DocumentAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 409, description: 'CHANGED_MEANWHILE, with details.by and details.at.' })
  change(@CurrentUser() user: RequestUser, @Employee() employeeId: string, @Document() documentId: string, @Body(new NamedFields(ChangeDocumentDto)) dto: Checked<ChangeDocumentDto>): Promise<DocumentDto> {
    return this.documents.change(user, employeeId, documentId, dto);
  }

  /** A POST, so no link and no address in the history of a browser leads to a document. */
  @RequirePermission('employee:private')
  @RequireStepUp()
  @RequireHrCode()
  @Post(':documentId/open')
  @HttpCode(200)
  @ApiOperation({ summary: 'The file of a document; each time is recorded' })
  @ApiResponse({ status: 200, description: 'The file.', content: { 'application/pdf': {}, 'image/jpeg': {}, 'image/png': {} } })
  @ApiResponse({ status: 503, description: 'DOCUMENT_NOT_READ: the store did not answer.' })
  async open(@CurrentUser() user: RequestUser, @Employee() employeeId: string, @Document() documentId: string, @Res() response: Response): Promise<void> {
    const { content, contentType, name } = await this.documents.open(user, employeeId, documentId);
    response.set({ 'Content-Type': contentType, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
    response.send(content);
  }

  @RequirePermission('employee:private', 'employee:write')
  @Post(':documentId/delete')
  @HttpCode(200)
  @ApiOperation({ summary: 'Delete a document for good. What it was, who deleted it, when and why stays' })
  @ApiBody({ type: DeleteDocumentDto })
  @ApiResponse({ status: 200, type: DocumentAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 409, description: 'CHANGED_MEANWHILE, with details.by and details.at.' })
  delete(@CurrentUser() user: RequestUser, @Employee() employeeId: string, @Document() documentId: string, @Body(new NamedFields(DeleteDocumentDto)) dto: Checked<DeleteDocumentDto>): Promise<DocumentDto> {
    return this.documents.delete(user, employeeId, documentId, dto);
  }
}
