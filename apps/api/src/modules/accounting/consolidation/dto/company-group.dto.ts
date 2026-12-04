import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { GlPartyType } from '@prisma/client';
import { IsBoolean, IsEnum, IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';

/** A company group's name (accounting roadmap 2, slice 10.2a). */
export class SaveCompanyGroupDto {
  @ApiProperty({ example: 'Acme group' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;
}

/** A company the person belongs to, to add to the group. */
export class AddGroupMemberDto {
  @ApiProperty() @IsUUID() companyId!: string;
}

/** A group report's range; the balance sheet reads only the end date. */
export class GroupReportQueryDto {
  @ApiPropertyOptional({ example: '2026-04-01', description: "Defaults to the start of the parent company's current fiscal year" }) @IsOptional() @IsISO8601({ strict: true }) from?: string;
  @ApiPropertyOptional({ example: '2027-03-31', description: 'Defaults to today' }) @IsOptional() @IsISO8601({ strict: true }) to?: string;
  @ApiPropertyOptional({ default: true, description: 'Take out amounts between the group’s companies (slice 10.2b); false shows them in' })
  @IsOptional()
  // Read the raw query value: implicit conversion would already have turned the string 'false' into true.
  @Transform(({ obj, key }) => {
    const raw: unknown = (obj as Record<string, unknown>)[key];
    if (raw === true || raw === 'true' || raw === '1') return true;
    if (raw === false || raw === 'false' || raw === '0') return false;
    return raw;
  })
  @IsBoolean()
  eliminate?: boolean;
}

/** Links a customer or supplier of this company to another company of its group, or (null) unlinks it (slice 10.2b). */
export class LinkGroupPartyDto {
  @ApiProperty({ enum: GlPartyType }) @IsEnum(GlPartyType) partyType!: GlPartyType;
  @ApiProperty() @IsUUID() partyId!: string;
  @ApiProperty({ nullable: true, description: 'A company of the same group; null unlinks' })
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  groupCompanyId!: string | null;
}
