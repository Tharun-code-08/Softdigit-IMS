import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CrmTaskRepeat } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const given = (_: unknown, value: unknown) => value !== undefined;

export class ChangeTaskDto {
  @ApiPropertyOptional() @ValidateIf(given) @Transform(trimmed) @IsString() @MinLength(1) @MaxLength(200) title?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Transform(trimmed) @IsString() @MaxLength(1000) note?: string | null;
  @ApiPropertyOptional() @ValidateIf(given) @IsDateString() dueAt?: string;
  @ApiPropertyOptional({ enum: CrmTaskRepeat }) @ValidateIf(given) @IsEnum(CrmTaskRepeat) repeat?: CrmTaskRepeat;
  @ApiPropertyOptional() @ValidateIf(given) @IsUUID() assigneeId?: string;
  @ApiPropertyOptional() @ValidateIf(given) @IsBoolean() done?: boolean;
}

/** A task stands alone, in a shop, or hangs on one record, which gives it its shop. */
export class AddTaskDto {
  @ApiProperty() @Transform(trimmed) @IsString() @MinLength(1) @MaxLength(200) title!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trimmed) @IsString() @MaxLength(1000) note?: string;
  @ApiProperty() @IsDateString() dueAt!: string;
  @ApiPropertyOptional({ enum: CrmTaskRepeat }) @IsOptional() @IsEnum(CrmTaskRepeat) repeat?: CrmTaskRepeat;
  @ApiPropertyOptional({ description: 'The person themselves when left out' }) @IsOptional() @IsUUID() assigneeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() shopId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() leadId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() dealId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() contactId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organisationId?: string;
}

export class TaskListDto {
  @ApiPropertyOptional({ enum: ['mine', 'given', 'all'] }) @IsOptional() @IsIn(['mine', 'given', 'all']) of?: 'mine' | 'given' | 'all';
  @ApiPropertyOptional() @IsOptional() @Transform(({ value }) => value === true || value === 'true') @IsBoolean() done?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsUUID() leadId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() dealId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() contactId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organisationId?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) page?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}
