import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { GlAccountType } from '@prisma/client';
import { IsBoolean, IsEnum, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

export class CreateGlAccountDto {
  @ApiProperty({ description: 'Group the account goes under; it takes the group’s root type' })
  @IsUUID()
  parentId!: string;

  @ApiProperty({ example: '5224' })
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  code!: string;

  @ApiProperty({ example: 'Courier Charges' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ enum: GlAccountType })
  @IsOptional()
  @IsEnum(GlAccountType)
  accountType?: GlAccountType;

  @ApiPropertyOptional({ description: 'A group holds accounts and is not posted to' })
  @IsOptional()
  @IsBoolean()
  isGroup?: boolean;

  @ApiPropertyOptional({ description: 'Leave empty for the base currency' })
  @IsOptional()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;
}

export class UpdateGlAccountDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ enum: GlAccountType, nullable: true })
  @IsOptional()
  @IsEnum(GlAccountType)
  accountType?: GlAccountType;

  @ApiPropertyOptional({ description: 'A frozen account takes no new postings' })
  @IsOptional()
  @IsBoolean()
  isFrozen?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
