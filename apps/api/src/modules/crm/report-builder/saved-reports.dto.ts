import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsNotEmpty, IsObject, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import { HIDE_FROM } from '../setup/crm-setup.schema';
import { DATASETS, type Dataset } from './report-fields';
import { FORMATS, type Format } from './report-file';

export const SHARE_WITH = ['OWNER', 'ADMIN', ...HIDE_FROM] as const;
const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SaveReportDto {
  @ApiProperty() @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(80) name!: string;
  @ApiProperty({ description: 'What the report is made of: names from the lists of `GET /crm/saved-reports/fields`' }) @IsObject() definition!: Record<string, unknown>;
  @ApiPropertyOptional({ enum: SHARE_WITH, isArray: true }) @IsOptional() @IsArray() @ArrayMaxSize(SHARE_WITH.length) @IsIn(SHARE_WITH, { each: true }) sharedRoles?: (typeof SHARE_WITH)[number][];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() onDashboard?: boolean;
  @ApiPropertyOptional({ nullable: true, description: 'Null stops the emails' }) @IsOptional() @ValidateIf((_, value) => value !== null) @IsObject() schedule?: Record<string, unknown> | null;
}

export class PreviewReportDto {
  @ApiProperty() @IsObject() definition!: Record<string, unknown>;
}

export class ReportFieldsDto {
  @ApiProperty({ enum: DATASETS }) @IsIn(DATASETS) dataset!: Dataset;
}

export class SavedListDto {
  @ApiPropertyOptional({ description: 'Only those that stand on the dashboard' }) @IsOptional() @IsIn(['true', 'false']) dashboard?: string;
}

export class ReportFileDto {
  @ApiPropertyOptional({ enum: FORMATS }) @IsOptional() @IsIn(FORMATS) format?: Format;
}
