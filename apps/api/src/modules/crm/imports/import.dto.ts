import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, Validate, ValidatorConstraint, type ValidatorConstraintInterface } from 'class-validator';
import { MAX_COLUMNS } from '../../../common/spreadsheets/file-inspection';
import { IMPORT_KINDS, IMPORT_TARGETS, type ColumnMap, type ImportKind } from './import-rows';

export const AGREED = ['enquiry', 'promotion', 'unknown'] as const;

/** The upload carries text fields only, so the columns arrive as JSON. */
const parsed = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

@ValidatorConstraint({ name: 'columnMap' })
class IsColumnMap implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (!Array.isArray(value) || value.length === 0 || value.length > MAX_COLUMNS) return false;
    const used = value.filter((one) => one !== null);
    return used.every((one) => IMPORT_TARGETS.some((target) => target.key === one) || (typeof one === 'string' && /^field:[a-z][a-z0-9_]{0,39}$/.test(one))) && new Set(used).size === used.length;
  }
  defaultMessage = () => 'Each column goes to one place, and each place is used once';
}

export class ReadImportDto {
  @ApiProperty({ required: false, enum: IMPORT_KINDS, description: 'Leads when left out' }) @IsOptional() @IsIn(IMPORT_KINDS) what?: ImportKind;
}
export class CheckLeadImportDto extends ReadImportDto {
  @ApiProperty({ description: 'JSON list: where each column goes, or null' }) @Transform(parsed) @Validate(IsColumnMap) columns!: ColumnMap;
  @ApiProperty() @IsUUID() shopId!: string;
}
export class SaveLeadImportDto extends CheckLeadImportDto {
  @ApiProperty({ required: false, description: 'For leads and deals' }) @IsOptional() @IsString() @MaxLength(40) sourceKey?: string;
  @ApiProperty({ description: '"rule", "none" or a person' }) @Matches(/^(rule|none|[0-9a-f-]{36})$/i) owner!: string;
  @ApiProperty({ enum: AGREED }) @IsIn(AGREED) agreed!: (typeof AGREED)[number];
  @ApiProperty({ required: false, description: 'How they agreed; needed unless it is not known' }) @IsOptional() @IsString() @MaxLength(500) proof?: string;
  @ApiProperty({ enum: ['add', 'skip', 'update'], description: 'Those this shop knows already: a new enquiry, left out, or their details changed' }) @IsIn(['add', 'skip', 'update']) known!: 'add' | 'skip' | 'update';
  @ApiProperty({ description: 'Made by the page once; a repeat gives the same answer' }) @IsString() @MinLength(8) @MaxLength(100) key!: string;
}
