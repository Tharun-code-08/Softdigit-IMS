import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ImportDomain, ImportIssueSeverity, ImportRowStatus, ImportStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

const blankToUndefined = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? undefined : value);

export class UploadImportDto {
  @ApiProperty({ enum: ImportDomain })
  @IsEnum(ImportDomain)
  domain!: ImportDomain;

  @ApiPropertyOptional({ description: 'Store used for rows that name none' })
  @IsOptional()
  @Transform(blankToUndefined)
  @IsUUID()
  defaultShopId?: string;

  @ApiPropertyOptional({ description: 'Date for rows that give none (yyyy-mm-dd)' })
  @IsOptional()
  @Transform(blankToUndefined)
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  effectiveDate?: string;

  @ApiPropertyOptional({ description: 'Alternative to the Idempotency-Key header' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{8,128}$/)
  idempotencyKey?: string;
}

export class SelectSheetDto {
  @ApiProperty()
  @IsString()
  @MaxLength(100)
  sheetName!: string;

  @ApiPropertyOptional({ description: '1-based row holding the column headers' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  headerRow?: number;
}

export class SaveMappingDto {
  @ApiProperty({ description: 'System field -> column index (0-based) or null', example: { sku: 0, name: 1 } })
  @IsObject()
  mapping!: Record<string, number | null>;

  @ApiPropertyOptional({ description: 'Save this mapping as a reusable profile under this name' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  profileName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  defaultShopId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  effectiveDate?: string | null;
}

export class ConfirmImportDto {
  @ApiPropertyOptional({ description: 'Import the valid rows and skip the invalid ones (master data only); skipped rows stay in the report' })
  @IsOptional()
  @IsBoolean()
  skipInvalidRows?: boolean;
}

export class RollbackImportDto {
  @ApiProperty({ minLength: 5 })
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}

export class ListImportsQueryDto {
  @IsOptional()
  @IsEnum(ImportDomain)
  domain?: ImportDomain;

  @IsOptional()
  @IsEnum(ImportStatus)
  status?: ImportStatus;

  @IsOptional()
  @IsUUID()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  take?: number;
}

export class ImportRowsQueryDto {
  @IsOptional()
  @IsEnum(ImportRowStatus)
  status?: ImportRowStatus;

  @IsOptional()
  @IsUUID()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  take?: number;
}

export class ImportIssuesQueryDto {
  @IsOptional()
  @IsEnum(ImportIssueSeverity)
  severity?: ImportIssueSeverity;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  rowNumber?: number;

  @IsOptional()
  @IsUUID()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  take?: number;
}

export class FileFormatQueryDto {
  @IsOptional()
  @IsIn(['csv', 'xlsx'])
  format?: 'csv' | 'xlsx';

  @IsOptional()
  @IsString()
  @MaxLength(40)
  template?: string;
}

export class ProfilesQueryDto {
  @IsOptional()
  @IsEnum(ImportDomain)
  domain?: ImportDomain;
}
