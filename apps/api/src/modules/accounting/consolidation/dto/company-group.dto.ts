import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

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
}
