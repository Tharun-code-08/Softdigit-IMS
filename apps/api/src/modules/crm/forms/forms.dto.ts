import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class FormDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(80) name!: string;
  @ApiProperty() @IsUUID() shopId!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(64) sourceKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) campaign?: string;
  @ApiProperty() @IsBoolean() active!: boolean;
  @ApiProperty({ description: 'The texts and questions of the form' }) @IsObject() content!: Record<string, unknown>;
}

export class FormSecretDto {
  @ApiProperty({ enum: ['hook', 'google'] }) @IsIn(['hook', 'google']) kind!: 'hook' | 'google';
}

export class FormQrDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(600) text!: string;
}
