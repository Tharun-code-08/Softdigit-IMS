import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

export class ApplyGstCategoryRulesDto {
  @ApiPropertyOptional({ default: false, description: 'Only report what would change.' })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}
