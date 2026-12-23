import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsOptional, IsUUID } from 'class-validator';

export class ReviewRunDto {
  @ApiPropertyOptional({ type: [String], format: 'uuid', description: 'The employees the user was shown as not calculated and agreed to leave out' })
  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  confirmedEmployeeIds?: string[];
}
