import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';

export const PARTY_TAX_PARTIES = ['all', 'customers', 'suppliers'] as const;
export const PARTY_TAX_FILTERS = ['all', 'missing', 'problems'] as const;
export type PartyTaxParties = (typeof PARTY_TAX_PARTIES)[number];
export type PartyTaxFilter = (typeof PARTY_TAX_FILTERS)[number];

/** Query of the Compliance "Party tax identity" list. */
export class ListPartyTaxDto {
  @ApiPropertyOptional({ enum: PARTY_TAX_PARTIES, default: 'all' })
  @IsOptional()
  @IsIn(PARTY_TAX_PARTIES)
  party?: PartyTaxParties;

  @ApiPropertyOptional({ enum: PARTY_TAX_FILTERS, default: 'all', description: 'missing: no GSTIN yet; problems: a GSTIN the portal reports cancelled, suspended, unknown or mistyped' })
  @IsOptional()
  @IsIn(PARTY_TAX_FILTERS)
  filter?: PartyTaxFilter;

  @ApiPropertyOptional({ description: 'Matches the name, code, GSTIN or PAN' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 25, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? null : value);

/** A party's tax identity. A field left out is left alone; null or blank clears it. */
export class UpdatePartyTaxIdentityDto {
  @ApiPropertyOptional({ nullable: true, example: '27AAPFU0939F1ZV', description: 'The GSTIN (or another tax id for a foreign party)' })
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(50)
  taxId?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'AAPFU0939F' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? (value.trim() === '' ? null : value.trim().toUpperCase()) : value))
  @ValidateIf((_, value) => value !== null)
  @Matches(/^[A-Z]{5}[0-9]{4}[A-Z]$/, { message: 'PAN must be 10 characters: five letters, four digits, a letter' })
  pan?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Suppliers only: the TDS section its bills deduct under; null for none' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  tdsSectionId?: string | null;
}
