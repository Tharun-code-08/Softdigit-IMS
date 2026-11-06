import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsDateString, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class CreateSupportSessionDto {
  @IsUUID()
  companyId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  justification!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  purpose!: string;

  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  requestedPermissions!: string[];

  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  requestedResources!: string[];

  @IsDateString()
  startsAt!: string;

  @IsDateString()
  expiresAt!: string;
}

export class SupportSessionDecisionDto {
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class SupportSessionListDto {
  @IsOptional()
  @Type(() => Number)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  limit?: number;
}
