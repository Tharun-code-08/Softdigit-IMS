import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsInt, IsNumber, IsOptional, IsUUID, Matches, Max, Min, ValidateNested } from 'class-validator';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MOST_MONEY = 1_000_000_000_000;

export class TargetLineDto {
  @ApiProperty() @IsUUID() userId!: string;
  /** A figure that is left out, null or 0 is no target. */
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(MOST_MONEY) wonValue?: number | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Min(0) @Max(100_000) dealsWon?: number | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Min(0) @Max(100_000) newLeads?: number | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Min(0) @Max(100_000) calls?: number | null;
  @ApiPropertyOptional({ nullable: true, description: 'The goal of one day' }) @IsOptional() @IsInt() @Min(0) @Max(1_000) callsADay?: number | null;
}

export class TargetsOfDto {
  @ApiProperty() @IsUUID() shopId!: string;
  @ApiProperty({ description: 'yyyy-mm' }) @Matches(MONTH) month!: string;
}

export class SetTargetsDto extends TargetsOfDto {
  @ApiProperty({ type: [TargetLineDto], description: 'Whoever is not named keeps what they have' })
  @IsArray() @ArrayMaxSize(300) @ArrayUnique((one: TargetLineDto) => one?.userId) @ValidateNested({ each: true }) @Type(() => TargetLineDto) people!: TargetLineDto[];
}

export class PerformanceDto {
  @ApiPropertyOptional({ description: 'yyyy-mm. Left out: this month' }) @IsOptional() @Matches(MONTH) month?: string;
}
