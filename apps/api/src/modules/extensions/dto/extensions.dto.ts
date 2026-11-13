import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { SEMVER, SNAKE_KEY, STATE_KEY } from '../manifest/extension-manifest.schema';

export class ExtensionManifestDto {
  @ApiProperty({ type: 'object', additionalProperties: true, description: 'Extension manifest (schema version 1)' })
  @IsObject()
  manifest!: Record<string, unknown>;
}

export class RollbackExtensionDto {
  @ApiProperty({ example: '1.0.0' })
  @IsString()
  @Matches(SEMVER, { message: 'version must look like 1.2.3' })
  version!: string;
}

export class ExtensionAuditQueryDto {
  @ApiPropertyOptional({ default: 50, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  take?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  cursor?: string;
}

export class ExtensionRecordsQueryDto extends ExtensionAuditQueryDto {
  @ApiPropertyOptional({ description: 'Only records in this workflow state' })
  @IsOptional()
  @Matches(STATE_KEY)
  state?: string;
}

export class CreateExtensionRecordDto {
  @ApiProperty({ type: 'object', additionalProperties: true, description: 'Values keyed by the entity field keys' })
  @IsObject()
  data!: Record<string, unknown>;
}

export class ExtensionRevisionDto {
  @ApiProperty({ description: 'Revision the change is based on (optimistic concurrency)' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  revision!: number;
}

export class UpdateExtensionRecordDto extends ExtensionRevisionDto {
  @ApiProperty({ type: 'object', additionalProperties: true })
  @IsObject()
  data!: Record<string, unknown>;
}

export class TransitionExtensionRecordDto extends ExtensionRevisionDto {
  @ApiProperty({ example: 'review' })
  @IsString()
  @MaxLength(40)
  @Matches(SNAKE_KEY)
  transition!: string;
}
