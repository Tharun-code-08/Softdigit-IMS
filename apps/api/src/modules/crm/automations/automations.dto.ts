import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';

export class RunListDto {
  @ApiPropertyOptional() @IsOptional() @IsIn(['RUNNING', 'WAITING', 'APPROVAL', 'DONE', 'STOPPED', 'FAILED']) state?: string;
}

export class RetryRunDto {
  /** True when the person saw that the message or call had gone: the run goes on without sending again. */
  @ApiPropertyOptional() @IsOptional() @IsBoolean() sent?: boolean;
}
