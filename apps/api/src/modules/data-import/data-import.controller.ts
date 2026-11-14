import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ImportDomain } from '@prisma/client';
import type { Response } from 'express';
import { BUSINESS_TEMPLATES } from '../../common/config/config-transfer';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { SkipEnvelope } from '../../common/decorators/skip-envelope.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { DataImportService } from './data-import.service';
import {
  ConfirmImportDto,
  FileFormatQueryDto,
  ImportIssuesQueryDto,
  ImportRowsQueryDto,
  ListImportsQueryDto,
  ProfilesQueryDto,
  RollbackImportDto,
  SaveMappingDto,
  SelectSheetDto,
  UploadImportDto,
} from './dto/data-import.dto';
import { importMulterOptions } from './import-multer.options';
import { IMPORT_DOMAIN_LIST } from './import-domains';
import { sampleFile } from './import-files';
import { ImportQuotaService } from './import-quota.service';

const uuid = new ParseUUIDPipe({ version: '4' });

function sendFile(res: Response, buffer: Buffer, fileName: string, contentType: string) {
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.send(buffer);
}

/**
 * Initial data imports (E21). Not tied to one tenant module: the service checks
 * each import domain's module and permission (products, suppliers, customers).
 */
@ApiTags('imports')
@ApiBearerAuth()
@Controller('imports')
export class DataImportController {
  constructor(
    private readonly imports: DataImportService,
    private readonly quotas: ImportQuotaService,
  ) {}

  @Get('domains')
  @RequirePermission('data_import:read')
  @ApiOperation({ summary: 'Import types with their fields, and whether the caller may run each' })
  domains(@CurrentUser() user: RequestUser) {
    const has = (p: string) => user.permissions.includes('*') || user.permissions.includes(p);
    return IMPORT_DOMAIN_LIST.map((d) => ({ ...d, allowed: has('data_import:write') && has(d.permission) }));
  }

  @Get('quota')
  @RequirePermission('data_import:read')
  @ApiOperation({ summary: 'Import limits for the plan and what is left this month' })
  quota(@CurrentUser() user: RequestUser) {
    return this.quotas.view(requireCompanyId(user));
  }

  @Get('templates/:domain')
  @RequirePermission('data_import:read')
  @SkipEnvelope()
  @ApiOperation({ summary: 'A sample file for an import type, optionally in an industry template’s format' })
  sample(@Param('domain', new ParseEnumPipe(ImportDomain)) domain: ImportDomain, @Query() query: FileFormatQueryDto, @Res() res: Response) {
    const format = query.format ?? 'csv';
    const template = query.template ? BUSINESS_TEMPLATES.find((t) => t.key === query.template) : undefined;
    if (query.template && !template) throw new BadRequestException({ code: 'UNKNOWN_TEMPLATE', message: 'Unknown industry template' });
    const buffer = sampleFile(domain, format, template?.catalog?.importFormats[domain]);
    const name = `${domain.toLowerCase().replace(/_/g, '-')}${template ? `-${template.key}` : ''}-sample.${format}`;
    sendFile(res, buffer, name, format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv; charset=utf-8');
  }

  @Get('mapping-profiles')
  @RequirePermission('data_import:read')
  @ApiOperation({ summary: 'Saved column mappings' })
  profiles(@CurrentUser() user: RequestUser, @Query() query: ProfilesQueryDto) {
    return this.imports.listProfiles(user, query.domain);
  }

  @Delete('mapping-profiles/:id')
  @RequirePermission('data_import:write')
  @ApiOperation({ summary: 'Delete a saved column mapping' })
  deleteProfile(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.imports.deleteProfile(user, id);
  }

  @Post()
  @RequirePermission('data_import:write')
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @UseInterceptors(FileInterceptor('file', importMulterOptions))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload a CSV or Excel file. Send an Idempotency-Key header; retrying with it returns the same import' })
  upload(
    @CurrentUser() user: RequestUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: UploadImportDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    if (!file) throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach the file to import' });
    return this.imports.upload(user, {
      domain: body.domain,
      idempotencyKey: (idempotencyKey ?? body.idempotencyKey ?? '').trim(),
      defaultShopId: body.defaultShopId ?? null,
      effectiveDate: body.effectiveDate ?? null,
      file,
    });
  }

  @Get()
  @RequirePermission('data_import:read')
  @ApiOperation({ summary: 'Import history, newest first' })
  list(@CurrentUser() user: RequestUser, @Query() query: ListImportsQueryDto) {
    return this.imports.list(user, query);
  }

  @Get(':id')
  @RequirePermission('data_import:read')
  @ApiOperation({ summary: 'One import: status, progress, counts, reconciliation' })
  detail(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.imports.detail(user, id);
  }

  @Post(':id/sheet')
  @HttpCode(200)
  @RequirePermission('data_import:write')
  @ApiOperation({ summary: 'Choose the sheet and header row of a workbook' })
  selectSheet(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() body: SelectSheetDto) {
    return this.imports.selectSheet(user, id, body);
  }

  @Put(':id/mapping')
  @RequirePermission('data_import:write')
  @ApiOperation({ summary: 'Save the column mapping and start validation' })
  saveMapping(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() body: SaveMappingDto) {
    return this.imports.saveMapping(user, id, body);
  }

  @Get(':id/rows')
  @RequirePermission('data_import:read')
  @ApiOperation({ summary: 'Staged rows with their issues (validation preview)' })
  rows(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Query() query: ImportRowsQueryDto) {
    return this.imports.rows(user, id, query);
  }

  @Get(':id/issues')
  @RequirePermission('data_import:read')
  @ApiOperation({ summary: 'Validation issues, filterable by severity and row' })
  issues(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Query() query: ImportIssuesQueryDto) {
    return this.imports.issues(user, id, query);
  }

  @Get(':id/error-report')
  @RequirePermission('data_import:read')
  @SkipEnvelope()
  @ApiOperation({ summary: 'Every validation issue as CSV or Excel' })
  async errorReport(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Query() query: FileFormatQueryDto, @Res() res: Response) {
    const report = await this.imports.errorReport(user, id, query.format ?? 'csv');
    sendFile(res, report.buffer, report.fileName, report.contentType);
  }

  @Post(':id/confirm')
  @HttpCode(200)
  @RequirePermission('data_import:write')
  @ApiOperation({ summary: 'Confirm the import; it is written in the background. Safe to retry' })
  confirm(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() body: ConfirmImportDto) {
    return this.imports.confirm(user, id, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermission('data_import:write')
  @ApiOperation({ summary: 'Cancel an import that has not started writing' })
  cancel(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.imports.cancel(user, id);
  }

  @Get(':id/rollback-eligibility')
  @RequirePermission('data_import:read')
  @ApiOperation({ summary: 'Whether the import can be reversed now, and what blocks it' })
  eligibility(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.imports.rollbackEligibility(user, id);
  }

  @Post(':id/rollback')
  @HttpCode(202)
  @RequirePermission('data_import:rollback')
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Reverse a completed import with compensating entries' })
  rollback(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() body: RollbackImportDto) {
    return this.imports.requestRollback(user, id, body);
  }
}
