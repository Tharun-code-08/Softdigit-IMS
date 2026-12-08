import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { Gstr2bService } from './gstr2b.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

/** A large GSTR-2B comes from the portal as several JSON files; up to 10 are read together. */
const gstr2bUpload: MulterOptions = {
  storage: memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 10, fields: 5, fieldSize: 64, parts: 16 },
  fileFilter: (_req, file, cb) => {
    if (!/\.json$/i.test(file.originalname ?? '')) {
      cb(new BadRequestException({ code: 'UNSUPPORTED_FILE_TYPE', message: 'Upload the GSTR-2B as the .json file the GST portal gives' }), false);
      return;
    }
    cb(null, true);
  },
};

export class Gstr2bUploadDto {
  @ApiPropertyOptional({ enum: ['true', 'false'], description: 'Replace the month already uploaded for this GSTIN (refused with 409 GSTR2B_EXISTS otherwise)' })
  @IsOptional()
  @IsIn(['true', 'false'])
  replace?: 'true' | 'false';
}

export class Gstr2bLinkDto {
  @ApiPropertyOptional({ description: 'The bill an invoice or debit note was booked as' }) @IsOptional() @IsUUID() supplierBillId?: string;
  @ApiPropertyOptional({ description: 'The supplier return a credit note was booked as' }) @IsOptional() @IsUUID() supplierReturnId?: string;
  @ApiPropertyOptional({ description: 'The bill of entry a bill of entry from the import section was recorded as (slice 9.4b)' }) @IsOptional() @IsUUID() billOfEntryId?: string;
}

export class Gstr2bAcceptDto {
  @ApiProperty({ example: 'Supplier rounded the tax per line' })
  @IsString()
  @IsNotEmpty()
  @MinLength(5, { message: 'Say why in a few words' })
  @MaxLength(500)
  note!: string;
}

export class Gstr2bCandidatesQueryDto {
  @ApiProperty({ description: 'The 2B document to find bills or returns for' }) @IsUUID() documentId!: string;
}

/**
 * GSTR-2B reconciliation (accounting roadmap 2, slice 9.1): reading needs compliance:report; uploading, matching and
 * accepting need compliance:write.
 */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('compliance')
// Pro and Plus: the everyday accounting a trial does not include. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_standard')
@Controller('accounting/gstr2b')
export class Gstr2bController {
  constructor(private readonly gstr2b: Gstr2bService) {}

  @RequirePermission('compliance:report')
  @Get()
  @ApiOperation({ summary: 'The GSTR-2Bs uploaded, newest month first' })
  list(@CurrentUser() user: RequestUser) {
    return this.gstr2b.list(requireCompanyId(user));
  }

  @RequirePermission('compliance:write')
  @Post()
  @UseInterceptors(FilesInterceptor('files', 10, gstr2bUpload))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: "Uploads a GSTIN's GSTR-2B for a month (the portal's JSON, one or several files) and matches it to the bills by number" })
  upload(@CurrentUser() user: RequestUser, @UploadedFiles() files: Express.Multer.File[] | undefined, @Body() dto: Gstr2bUploadDto) {
    if (!files?.length) throw new BadRequestException('Choose the GSTR-2B JSON file downloaded from the GST portal');
    return this.gstr2b.upload(user, requireCompanyId(user), files, dto.replace === 'true');
  }

  @RequirePermission('compliance:report')
  @Get(':id')
  @ApiOperation({ summary: 'The reconciliation: each 2B document matched, mismatched, suggested or not in the books, bills not in the 2B, and the credit' })
  reconciliation(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.gstr2b.reconciliation(requireCompanyId(user), id);
  }

  @RequirePermission('compliance:report')
  // Downloading a report starts at Pro; the trial reads it on screen.
  @RequiresPlanFeature('report_export', { reads: true })
  @Get(':id/csv')
  @ApiOperation({ summary: 'The reconciliation as CSV' })
  async csv(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Res() res: Response) {
    const file = await this.gstr2b.reconciliationCsv(requireCompanyId(user), id);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.filename}"` });
    res.send(file.content);
  }

  @RequirePermission('compliance:report')
  @Get(':id/candidates')
  @ApiOperation({ summary: 'Bills (or returns, for a credit note) of the same supplier GSTIN a 2B document could be linked to' })
  candidates(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Query() query: Gstr2bCandidatesQueryDto) {
    return this.gstr2b.candidates(requireCompanyId(user), id, query.documentId);
  }

  @RequirePermission('compliance:write')
  @Post(':id/rematch')
  @HttpCode(200)
  @ApiOperation({ summary: 'Matches unlinked documents by number again, dropping links to voided bills' })
  rematch(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.gstr2b.rematch(user, requireCompanyId(user), id);
  }

  @RequirePermission('compliance:write')
  @Post(':id/documents/:documentId/link')
  @HttpCode(200)
  @ApiOperation({ summary: 'Links a 2B document to a bill or supplier return by hand' })
  link(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Param('documentId', new ParseUUIDPipe()) documentId: string, @Body() dto: Gstr2bLinkDto) {
    return this.gstr2b.link(user, requireCompanyId(user), id, documentId, dto);
  }

  @RequirePermission('compliance:write')
  @Post(':id/documents/:documentId/unlink')
  @HttpCode(200)
  @ApiOperation({ summary: "Removes a 2B document's link" })
  unlink(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Param('documentId', new ParseUUIDPipe()) documentId: string) {
    return this.gstr2b.unlink(user, requireCompanyId(user), id, documentId);
  }

  @RequirePermission('compliance:write')
  @Post(':id/documents/:documentId/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Accepts a mismatch, or a document not in the books, as it stands, with why' })
  accept(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Param('documentId', new ParseUUIDPipe()) documentId: string, @Body() dto: Gstr2bAcceptDto) {
    return this.gstr2b.accept(user, requireCompanyId(user), id, documentId, dto.note);
  }

  @RequirePermission('compliance:write')
  @Post(':id/documents/:documentId/unaccept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Withdraws an acceptance' })
  unaccept(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Param('documentId', new ParseUUIDPipe()) documentId: string) {
    return this.gstr2b.unaccept(user, requireCompanyId(user), id, documentId);
  }

  @RequirePermission('compliance:write')
  @Delete(':id')
  @ApiOperation({ summary: 'Removes an uploaded GSTR-2B and its links (the bills are untouched)' })
  remove(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.gstr2b.remove(user, requireCompanyId(user), id);
  }
}
