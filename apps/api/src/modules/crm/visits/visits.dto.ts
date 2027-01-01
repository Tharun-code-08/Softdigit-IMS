import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const given = (_: unknown, value: unknown) => value !== undefined;
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** A visit is at one lead, person or customer, which gives it its shop. */
export class AddVisitDto {
  @ApiProperty({ description: 'YYYY-MM-DD' }) @Matches(DAY) onDay!: string;
  @ApiPropertyOptional({ description: 'Who goes; the person themselves when left out' }) @IsOptional() @IsUUID() userId?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trimmed) @IsString() @MaxLength(300) purpose?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() leadId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() contactId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() customerId?: string;
}
export class ChangeVisitDto {
  @ApiPropertyOptional() @ValidateIf(given) @Matches(DAY) onDay?: string;
  @ApiPropertyOptional() @ValidateIf(given) @IsUUID() userId?: string;
  @ApiPropertyOptional() @ValidateIf(given) @Transform(trimmed) @IsString() @MaxLength(300) purpose?: string;
}
export class VisitOrderDto {
  @ApiProperty({ type: [String], description: 'All visits of one person on one day, in the order they are made' }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @IsUUID(undefined, { each: true }) ids!: string[];
}
export class VisitListDto {
  @ApiPropertyOptional({ enum: ['mine', 'all'] }) @IsOptional() @IsIn(['mine', 'all']) of?: 'mine' | 'all';
  @ApiPropertyOptional({ description: 'YYYY-MM-DD; today when left out' }) @IsOptional() @Matches(DAY) from?: string;
  @ApiPropertyOptional({ description: 'YYYY-MM-DD, this day too' }) @IsOptional() @Matches(DAY) to?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() userId?: string;
  @ApiPropertyOptional({ description: 'The visits at one person, of all days' }) @IsOptional() @IsUUID() contactId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() leadId?: string;
}

/** Where the device was, at this moment only. Left out when it cannot tell. */
export class PlaceDto {
  @ApiProperty() @IsNumber() @Min(-90) @Max(90) latitude!: number;
  @ApiProperty() @IsNumber() @Min(-180) @Max(180) longitude!: number;
  @ApiProperty({ description: 'Metres' }) @IsNumber() @Min(0) @Max(1_000_000) accuracy!: number;
}
export class CheckInDto {
  @ApiPropertyOptional({ type: PlaceDto }) @IsOptional() @ValidateNested() @Type(() => PlaceDto) place?: PlaceDto;
  @ApiPropertyOptional({ description: 'When it was, for a phone that had no signal. Up to 12 hours ago' }) @IsOptional() @IsDateString() at?: string;
}
export class NextTaskDto {
  @ApiProperty() @Transform(trimmed) @IsString() @MinLength(1) @MaxLength(200) title!: string;
  @ApiProperty() @IsDateString() dueAt!: string;
}
export class CheckOutDto extends CheckInDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trimmed) @IsString() @MaxLength(2000) outcome?: string;
  @ApiPropertyOptional({ description: 'Whether they spoke with somebody. Then the lead counts as contacted' }) @IsOptional() @IsBoolean() met?: boolean;
  @ApiPropertyOptional({ type: NextTaskDto, description: 'What is to be done next' }) @IsOptional() @ValidateNested() @Type(() => NextTaskDto) task?: NextTaskDto;
}
