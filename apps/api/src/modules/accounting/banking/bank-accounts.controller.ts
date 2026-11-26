import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { BankAccountKind, BankTransactionStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { memoryStorage } from 'multer';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import type { DateOrder, StatementMapping } from './bank-statement';
import { BankAccountsService } from './bank-accounts.service';
import { BankRulesService } from './bank-rules.service';
import { TrialDocumentCap } from '../../billing/decorators/trial-document-cap.decorator';

/** Statements are small: 5 MB, one file, in memory (checked before it is read). */
const statementUpload: MulterOptions = {
  storage: memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 10, fieldSize: 4096, parts: 12 },
  fileFilter: (_req, file, cb) => {
    if (!/\.(csv|xlsx|xls)$/i.test(file.originalname ?? '')) {
      cb(new BadRequestException({ code: 'UNSUPPORTED_FILE_TYPE', message: 'Upload the statement as a .csv, .xlsx or .xls file' }), false);
      return;
    }
    cb(null, true);
  },
};

export class BankAccountDto {
  @ApiProperty({ example: 'HDFC Bank' }) @IsString() @IsNotEmpty() @MaxLength(100) bankName!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) branch?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(150) accountHolder?: string;
  @ApiProperty({ example: '50200012345678' }) @IsString() @IsNotEmpty() @MaxLength(30) accountNumber!: string;
  @ApiPropertyOptional({ example: 'HDFC0001234' }) @IsOptional() @IsString() @MaxLength(11) ifsc?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(11) swift?: string;
  @ApiPropertyOptional({ enum: BankAccountKind }) @IsOptional() @IsEnum(BankAccountKind) kind?: BankAccountKind;
  @ApiPropertyOptional({ nullable: true, description: 'The branch (shop) it belongs to' }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() shopId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isDefault?: boolean;
}

export class CreateBankAccountDto extends BankAccountDto {
  @ApiPropertyOptional({ description: 'An existing bank ledger (a BANK account in the chart); left out, a new one is made under Bank Accounts' })
  @IsOptional()
  @IsUUID()
  glAccountId?: string;

  @ApiPropertyOptional({ description: "The new ledger's name (defaults to the bank and the account's last digits)" }) @IsOptional() @IsString() @MaxLength(120) ledgerName?: string;
  @ApiPropertyOptional({ description: "The new ledger's code (defaults to the next under Bank Accounts)" }) @IsOptional() @IsString() @MaxLength(20) ledgerCode?: string;
}

export class UpdateBankAccountDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(100) bankName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) branch?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(150) accountHolder?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(30) accountNumber?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(11) ifsc?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(11) swift?: string;
  @ApiPropertyOptional({ enum: BankAccountKind }) @IsOptional() @IsEnum(BankAccountKind) kind?: BankAccountKind;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() shopId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isDefault?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class BankTransactionsQueryDto {
  @ApiPropertyOptional({ example: '2026-11-01' }) @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional({ example: '2026-11-30' }) @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional({ enum: BankTransactionStatus }) @IsOptional() @IsEnum(BankTransactionStatus) status?: BankTransactionStatus;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) take?: number;
}

export class StatementPreviewDto {
  @ApiPropertyOptional({ description: 'The sheet to read (a workbook with several)' }) @IsOptional() @IsString() @MaxLength(100) sheet?: string;
}

export class StatementImportDto extends StatementPreviewDto {
  @ApiProperty({ example: 3, description: 'The header row (1-based); transactions are read below it' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  headerRow!: number;

  @ApiProperty({ example: '{"date":0,"description":1,"reference":2,"withdrawal":4,"deposit":5,"balance":6}', description: 'The column (0-based) of each field, as JSON' })
  @IsString()
  @MaxLength(1000)
  mapping!: string;

  @ApiProperty({ enum: ['DMY', 'MDY', 'YMD'] })
  @IsIn(['DMY', 'MDY', 'YMD'])
  dateOrder!: DateOrder;
}

const parseMapping = (raw: string): StatementMapping => {
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
    return value as StatementMapping;
  } catch {
    throw new BadRequestException('The column mapping is not valid JSON');
  }
};

/** Company bank accounts and their statements. Reading needs accounting:read; changing them, accounting:bank. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting/bank-accounts')
export class BankAccountsController {
  constructor(
    private readonly banks: BankAccountsService,
    private readonly rules: BankRulesService,
  ) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: "The company's bank accounts with their ledger's book balance and their statements' last balance" })
  list(@CurrentUser() user: RequestUser) {
    return this.banks.list(requireCompanyId(user));
  }

  @RequirePermission('accounting:bank')
  @TrialDocumentCap('bank_accounts')
  @Post()
  @ApiOperation({ summary: 'Add a bank account for a bank ledger (an existing one, or a new one under Bank Accounts)' })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateBankAccountDto) {
    return this.banks.create(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:bank')
  @Patch(':id')
  @ApiOperation({ summary: "Change a bank account's details, make it the default, or set it inactive" })
  update(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateBankAccountDto) {
    return this.banks.update(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:read')
  @Get(':id/transactions')
  @ApiOperation({ summary: "A bank account's statement transactions, newest first" })
  transactions(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Query() query: BankTransactionsQueryDto) {
    return this.banks.transactions(requireCompanyId(user), id, query);
  }

  @RequirePermission('accounting:read')
  @Get(':id/statements')
  @ApiOperation({ summary: "A bank account's statement imports, newest first" })
  imports(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.banks.imports(requireCompanyId(user), id);
  }

  @RequirePermission('accounting:bank')
  @Post(':id/statements/preview')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', statementUpload))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'How a statement file would be read: header, columns, date order, a sample and what it would import' })
  preview(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @UploadedFile() file: Express.Multer.File | undefined, @Body() dto: StatementPreviewDto) {
    return this.banks.preview(requireCompanyId(user), id, file, { sheet: dto.sheet });
  }

  @RequirePermission('accounting:bank')
  @Post(':id/statements')
  @UseInterceptors(FileInterceptor('file', statementUpload))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Import a statement with the given columns (lines already imported are not added again), then match what matches beyond doubt and run the bank rules' })
  async import(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @UploadedFile() file: Express.Multer.File | undefined, @Body() dto: StatementImportDto) {
    const companyId = requireCompanyId(user);
    const result = await this.banks.import(user, companyId, id, file, { sheet: dto.sheet, headerRow: dto.headerRow, mapping: parseMapping(dto.mapping), dateOrder: dto.dateOrder });
    if (!result.imported) return { ...result, autoMatched: 0, rules: null };
    const { matched, rules } = await this.rules.autoReconcile(user, companyId, id);
    return { ...result, autoMatched: matched, rules };
  }

  @RequirePermission('accounting:bank')
  @Delete(':id/statements/:importId')
  @ApiOperation({ summary: 'Undo a statement import (while none of its transactions is reconciled)' })
  undoImport(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Param('importId', new ParseUUIDPipe()) importId: string) {
    return this.banks.undoImport(user, requireCompanyId(user), id, importId);
  }
}
