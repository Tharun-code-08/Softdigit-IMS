import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsObject, IsOptional, IsUUID } from 'class-validator';

export class RunListDto {
  @ApiPropertyOptional() @IsOptional() @IsIn(['RUNNING', 'WAITING', 'APPROVAL', 'DONE', 'STOPPED', 'FAILED']) state?: string;
}

export class TestAutomationDto {
  @ApiProperty() @IsUUID() leadId!: string;
  /** Kept as it was sent: the automation's own schema checks it, and implicit conversion would turn "false" into true. */
  @ApiProperty({ type: Object }) @Transform(({ obj }) => obj.automation) @IsObject() automation!: Record<string, unknown>;
}

export class RetryRunDto {
  /** True when the person saw that the message or call had gone: the run goes on without sending again. */
  @ApiPropertyOptional() @IsOptional() @IsBoolean() sent?: boolean;
}
